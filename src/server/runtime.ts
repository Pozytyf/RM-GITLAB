/** Runtime classification is based only on the explicit Node environment. */
export function isHostedDeploymentRuntime(): boolean {
  // Backward-compatible helper: hosting vendors are deliberately not detected.
  return process.env.NODE_ENV === 'production';
}

export function isProductionLikeRuntime(): boolean {
  return process.env.NODE_ENV === 'production';
}

/** Preview tokens are limited to explicit local development environments. */
export function isLocalDevelopmentRuntime(): boolean {
  return process.env.NODE_ENV === 'development';
}
