import path from 'path';
import fs from 'fs';
import { spawn } from 'child_process';
import { Container } from 'typedi';
import { v4 as uuidv4 } from 'uuid';
import { downloadArchive } from '../../linea/repo.js';
import { extractArchive, normalizeProductSpec } from '../../linea/featureModel.js';
import { properties } from '../../model/connectors/properties.js';
import ProductSpecService, { ProductSpecUnavailableError } from '../../model/services/ProductSpecService.js';
import { productAccess } from '../tools/git.js';

/**
 * A product's own tests, run against a fix the resolver proposes: the product is downloaded at a branch, the fix's file edits are
 * written over it, and the test command of its spec runs (in a throwaway Docker container when there is an image for it). The
 * resolver uses it to check its fix before posting it in the product's issue.
 */

// how long a product's tests may run (PRODUCT_TEST_TIMEOUT_MS, default 5 minutes)
const getTestTimeoutMs = () => Number(process.env.PRODUCT_TEST_TIMEOUT_MS) || 300000;

// the containers still running, removed if the process stops
const activeContainers = new Set();
const cleanupContainers = () => {
  for (const id of activeContainers) {
    try { spawn('docker', ['rm', '-f', id], { detached: true, stdio: 'ignore' }).unref(); } catch {}
  }
  activeContainers.clear();
};
process.once('exit', cleanupContainers);
process.once('SIGTERM', () => { cleanupContainers(); process.exit(0); });
process.once('SIGINT', () => { cleanupContainers(); process.exit(0); });

// the product with its real spec (from the host): its test command lives there
const productWithSpec = async ({ productId, userId, context }) => {
  const access = await productAccess({ productId, userId });
  const { product } = access;
  const { spec, source, reason } = await Container.get(ProductSpecService).getSpecFromHostOrCache({
    productProjectId: product.repo.id, fallbackSpec: product.spec, context, userId,
  });
  if (reason === 'infra') {
    throw new ProductSpecUnavailableError(
      `The spec of product ${productId} could not be read on the git host, so its real spec (features, test environment) is not known. `
      + 'Stopping rather than deciding a test verdict on a possibly stale copy. Try again once the git host answers.',
    );
  }
  product.spec = source === 'repo' ? normalizeProductSpec({ spec }) : spec;
  return access;
};

const detectTestImage = (dir) => {
  if (fs.existsSync(path.join(dir, 'package.json'))) return 'node:20';
  if (fs.existsSync(path.join(dir, 'pom.xml'))) return 'maven:3.9-eclipse-temurin-17';
  if (fs.existsSync(path.join(dir, 'build.gradle')) || fs.existsSync(path.join(dir, 'build.gradle.kts'))) {
    return fs.existsSync(path.join(dir, 'gradlew')) ? 'eclipse-temurin:21-jdk' : 'gradle:8-jdk21';
  }
  if (fs.existsSync(path.join(dir, 'go.mod'))) return 'golang:1.22';
  if (fs.existsSync(path.join(dir, 'requirements.txt')) || fs.existsSync(path.join(dir, 'pyproject.toml'))) return 'python:3.12';
  if (fs.existsSync(path.join(dir, 'Cargo.toml'))) return 'rust:1.77';
  return null;
};

const runLocal = (cmd, cwd, log) => new Promise((resolve) => {
  const proc = spawn(cmd, { cwd, shell: true });
  const timeoutMs = getTestTimeoutMs();
  const timer = timeoutMs
    ? setTimeout(() => {
        log(`\n[error] Test timed out after ${timeoutMs / 1000}s — killing process.\n`);
        try { proc.kill('SIGTERM'); } catch {}
      }, timeoutMs)
    : null;
  proc.stdout.on('data', (chunk) => log(chunk.toString()));
  proc.stderr.on('data', (chunk) => log(chunk.toString()));
  proc.on('close', (code) => {
    if (timer) clearTimeout(timer);
    if (code === 127) log(`\n[error] "${cmd.split(/\s+/)[0]}" was not found — install it on the server, or give the product a Docker image.\n`);
    resolve(code ?? 1);
  });
  proc.on('error', (err) => {
    if (timer) clearTimeout(timer);
    log(`[error] ${err.message}\n`);
    resolve(1);
  });
});

// spawn a process and give what it printed; reject on a non-zero exit
const spawnCapture = (cmd, args) => new Promise((resolve, reject) => {
  const proc = spawn(cmd, args, { shell: false });
  let stdout = '';
  let stderr = '';
  proc.stdout?.on('data', (d) => { stdout += d; });
  proc.stderr?.on('data', (d) => { stderr += d; });
  proc.on('close', (code) => (code !== 0 ? reject(new Error(stderr.trim() || `${cmd} exited with code ${code}`)) : resolve(stdout.trim())));
  proc.on('error', reject);
});

// create a container, copy the product in, run and stream it, remove it
const runInDocker = async (cmd, srcDir, image, log) => {
  let containerId = null;
  const timeoutMs = getTestTimeoutMs();
  const forceRemove = async (id) => {
    activeContainers.delete(id);
    try { await spawnCapture('docker', ['rm', '-f', id]); } catch {}
  };
  try {
    containerId = await spawnCapture('docker', ['create', '-w', '/workspace', image, 'sh', '-c', cmd]);
    activeContainers.add(containerId);
    await spawnCapture('docker', ['cp', `${srcDir}/.`, `${containerId}:/workspace/`]);
    const exitCode = await new Promise((resolve) => {
      const proc = spawn('docker', ['start', '--attach', containerId], { shell: false });
      let done = false;
      let timer = null;
      const finish = (code) => {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        resolve(code ?? 1);
      };
      timer = timeoutMs
        ? setTimeout(() => {
            log(`\n[error] Test timed out after ${timeoutMs / 1000}s — stopping container.\n`);
            try { spawn('docker', ['stop', containerId], { stdio: 'ignore' }); } catch {}
            finish(1);
          }, timeoutMs)
        : null;
      proc.stdout.on('data', (chunk) => log(chunk.toString()));
      proc.stderr.on('data', (chunk) => log(chunk.toString()));
      proc.on('close', (code) => finish(code));
      proc.on('error', (err) => {
        log(`[error] ${err.message}\n`);
        finish(1);
      });
    });
    await forceRemove(containerId);
    return exitCode;
  } catch (err) {
    log(`[docker error] ${err.message}\n`);
    if (containerId) await forceRemove(containerId);
    return 1;
  }
};

/** `{ passed, exitCode, log, noTestCommand }` of the product's tests at `branch` with `fileEdits` written over it. */
export const testFileEdits = async ({ userId, productId, branch, fileEdits = [] }) => {
  const tmp = path.join(properties.paths.output, `sync-test-${uuidv4()}`);
  fs.mkdirSync(tmp, { recursive: true });
  const lines = [];
  const log = (line) => lines.push(line);

  try {
    const { product } = await productWithSpec({ productId, userId, context: `productTests: product ${productId}` });
    const testEnv = product.spec?.basicData?.testEnvironment ?? {};
    if (!testEnv.command) return { passed: false, exitCode: 0, log: '', noTestCommand: true };

    log(`Downloading product at branch "${branch}"...\n`);
    const { dir } = await extractArchive({
      source: await downloadArchive({ id: product.repo.id, userId, ref: branch }),
      destDir: path.join(tmp, 'product'),
      prefix: '',
    });

    log(`Applying ${fileEdits.length} resolution edit(s)...\n`);
    for (const edit of fileEdits) {
      if (!edit?.path || edit.newContent == null) continue;
      const dest = path.join(dir, edit.path);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      if (edit.action === 'delete') {
        try { fs.rmSync(dest, { force: true }); } catch {}
      } else {
        fs.writeFileSync(dest, edit.newContent, 'utf8');
      }
    }

    const image = testEnv.image || detectTestImage(dir) || null;
    if (image) log(`[image] ${image}\n`);
    log(`Running: ${testEnv.command}${image ? ` (in ${image})` : ''}\n`);
    const exitCode = image ? await runInDocker(testEnv.command, dir, image, log) : await runLocal(testEnv.command, dir, log);
    return { passed: exitCode === 0, exitCode, log: lines.join(''), noTestCommand: false };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
};
