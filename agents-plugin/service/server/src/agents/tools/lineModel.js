import { FEATURE_MODEL_PATH, readFeatureModelUvl } from '../../linea/featureModelFormat.js';
import { readFile } from '../../linea/repo.js';
import { parseFeatureModel, validateModelAgainstSelections } from '../../linea/featureModel.js';
import { normalizeFeatureSelection } from './splContext.js';
import { fmType } from '../../utils/fmType.js';

/**
 * The line's feature model, as the agents read it: UVL, whatever the line keeps (see linea/featureModelFormat.js).
 */

// where a line made before lines had their own model file (no spl.json) keeps its feature model, already as UVL
export const LEGACY_MODEL_PATH = 'src/platform/model.uvl';

/** Read the line's feature model from its repository, as UVL; an older line's from where it keeps it. */
export const readLineModel = async ({ lineProjectId, lineId, userId }) => {
  if (await readFile({ id: lineProjectId, userId, path: FEATURE_MODEL_PATH })) {
    return { type: 'UVL', path: FEATURE_MODEL_PATH, content: await readFeatureModelUvl({ lineProjectId, lineId, userId }) };
  }
  const legacy = await readFile({ id: lineProjectId, userId, path: LEGACY_MODEL_PATH });
  if (legacy === null) throw new Error(`The line has no feature model (neither ${FEATURE_MODEL_PATH} nor ${LEGACY_MODEL_PATH} on main)`);
  return { type: 'UVL', path: LEGACY_MODEL_PATH, content: legacy };
};

/**
 * Whether a model still admits every product's selection of features: `{ valid, broken: [{ name, reason }] }`. A change to the line
 * must not leave a product with a selection the model no longer allows.
 */
export const validateModelAgainstProducts = ({ modelContent, type, products }) => {
  const model = parseFeatureModel({ content: modelContent, type: fmType(type) });
  const selections = products.map((product) => ({
    name: product.spec?.basicData?.name ?? String(product._id),
    features: normalizeFeatureSelection({ spec: product.spec }),
  }));
  return validateModelAgainstSelections({ model, selections });
};
