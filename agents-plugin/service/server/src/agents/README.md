# `server/src/agents` — the four agents

Four agents keep a Software Product Line (the line, or SPL) and its products in step. They work on **issues** of the git host, always
**through LINEA** (agents never talks to the host), and **a person decides in each issue**: the agents propose, people choose with a label
or a comment.

```
              Product updater (SPL → products)
        ┌──────────────────────────────────────────┐
  ⟲ SPL evolver      SPL                       Product      ⟲ Product evolver
        └──────────────────────────────────────────┘
               Harvester (products → SPL)
```

| Agent | Starts when | Does | The person, in the issue |
|---|---|---|---|
| **Harvester** (`harvester`) | a merge request is merged into a product's main | decides whether the line should take the change; if so, opens an issue on the line | `harvest::accepted`, or closes it |
| **Product updater** (`product-updater`) | a merge request is merged into the line | generates every product again; one that breaks gets an issue, and for conflicts the resolver (`sync`) posts a fix there | `update::approved` applies it, a comment refines it, `update::rejected` (or closing) drops it |
| **SPL evolver** (`spl-evolver`) | an issue of the line labelled `agent::evolve`, or a harvest the line accepted | posts a plan in the issue; once approved, writes the change on a branch and opens a merge request that closes the issue | `plan::approved`, or a comment and it plans again |
| **Product evolver** (`product-evolver`) | an issue of a product labelled `agent::evolve` | the same, on the product | the same |

They involve one another through the git host: an SPL evolver's merge request, once merged, is what the Product updater takes to the
products; a Product evolver's, once merged, is what the Harvester looks at; an issue the Harvester opened and a person accepted is what the
SPL evolver plans.

## How they start

- **A push to main** of a product or of the line (a merge): LINEA tells this service (`git:pushed`, on `/api/events`) and the agent for
  it looks at once (`triggers/pushTrigger.js`).
- **On their own, as each line's settings say** (set on the Agents pages; `models/LineSettings.js`): by default every hour at what was
  merged (Harvester, Product updater) and every half hour at the issues (evolvers, the fixes in the products' issues). A look only reads
  through LINEA and starts what is due; it is a fallback for what people do on the host itself, since a merge and an action from the
  pages wake the agent at once. `triggers/scheduler.js` ticks every minute as `BOT_USER`; `AGENTS_SCHEDULER=off` stops it.
- **The evolvers' review**, when the line turns it on: every few days the SPL evolver reviews the line and the Product evolver each
  product, and suggest improvements as issues waiting on a person (`evolver::suggestion`); `agent::evolve` hands one over.
- **By hand**, from each agent's page in LINEA (`POST /api/agents/scan { agent, lineId? }`).

Every look asks LINEA what was merged and how the issues stand, and starts only what has not been done: a push that arrives twice, or a
look right after another, starts nothing.

## The language they write in

What the agents write on the git host (issues, plans, fixes, comments, merge requests) and their notifications is in the line's
language, a setting of the line (`language`: en, es, gl; English by default): the fixed words are in `definitions/words.js`, and the
model is told the language with the line's instructions (`writeIn`). It is one language per line, not each reader's, since the whole
team reads it on the host. The labels stay in English in every language: they are what the agents read.

## What they spend on the AI

Every call to the model adds its tokens to the run it was made for (`core/usage.js`: the runner runs each step for its run), and a
run shows them; so does what the agents remember of a run, and the chat about it. The chat about a whole line counts for the line
(`models/AiUsage.js`). A line's month is the sum of both; its settings can set a monthly limit (`budget.monthlyTokens`, 0 for none,
cache reads not counted). Past it, nothing starts by itself until the next month (timed looks, reviews, pushes); a person can still
ask an agent from its page.

## The conversation in an issue

The agents write on the host as the person they act for, so their comments carry that person's name. What tells them apart is a line
nobody reads at the top of each one (`<!-- linea:<agent> ... -->`); what a person said is what comes after the last of those, and what
they decide is a label (`issues/issueLoop.js`).

A person can decide on the issue itself or from the issue's panel in LINEA's Agents pages (`POST /api/agents/issues/:kind/:id/:number/act`,
`issues/issueActions.js`): approve, reject, hand to an evolver, comment, close. Each is the same label or comment, written through LINEA
as that person, after which the agent that has the issue looks at once. What was done from the pages is kept (`models/IssueAction.js`)
so the panel can tell it among the comments; label changes made on the host itself are not, since LINEA does not pass them on.

## Layout

```
definitions/   the agents: harvesterAgent, productUpdaterAgent, evolverAgents (SPL and Product), syncAgent (the resolver), and the
               words each writes on the host (*Issue.js)
triggers/      what starts them: pushTrigger, harvesterScan, issueWatch; actors (who they act as)
issues/        the conversation in an issue (issueLoop) and the issues of each agent for the pages (agentIssues)
core/          the run engine: AgentRunner (steps, pauses, recovery after a restart), the durable tool loop, the LLM, events to the pages
knowledge/     the chat about a piece of work (it reads the run)
sync/, tools/  the resolver's parts, and what the agents read through LINEA (feature model, products, repositories)
models/        runs, memory, configuration, threads (Mongo, this service's own database)
rest/          the API the pages call
```

## Adding an agent

A definition is `{ type, title, description, scope: 'line' | 'product', steps: [{ name, kind, run(ctx) }] }`, registered with
`registerAgent` and imported from `definitions/index.js`. A step returns `{ output }` (recorded) and, the last one, `{ result }`. What it
needs from the git host goes through `linea/issues.js` and `linea/repo.js`. Then give it its trigger, its entry in `issues/agentIssues.js`
and `rest/agentController.js` (`AGENT_TYPES`), and its place in the pages (`client/agents/agentsCatalog.js`).
