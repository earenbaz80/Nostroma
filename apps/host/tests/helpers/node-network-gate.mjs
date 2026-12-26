/**
 * On Node <25 the Node permission fallback fails closed because --permission does not gate the
 * network. Tests that exercise shell, verification, job or eval mechanics simulate a Node
 * release with --allow-net so they stay deterministic on CI Node 24. The fail-closed path is
 * covered by own-sandbox.test.mjs and own-secrets.test.mjs with the real Node flags.
 */
export function simulateNodeNetworkGate() {
  if (!process.allowedNodeEnvironmentFlags.has('--allow-net')) {
    process.allowedNodeEnvironmentFlags = new Set([...process.allowedNodeEnvironmentFlags, '--allow-net']);
  }
}
