import { Container } from 'typedi';

/**
 * Whether a proposed write may be applied without a person. In the agents' flow it never is: a person decides in the issue (for the
 * resolver's fix, in the product's issue, which the issue watch turns into the decision). A run that proposes something pauses there.
 */
export default class ApprovalGate {
  // { outcome: 'require', reason }: `reason` is the stable code the pages show for why it waits
  decide = async () => ({ outcome: 'require', reason: 'issue' });
}

Container.set(ApprovalGate, new ApprovalGate());
