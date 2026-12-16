export function isHostedDeploymentRuntime(): boolean {
  return Boolean(
    process.env.VERCEL ||
      process.env.RAILWAY_PUBLIC_DOMAIN ||
      process.env.RAILWAY_ENVIRONMENT ||
      process.env.FLY_APP_NAME,
  );
}

export function isProductionLikeRuntime(): boolean {
  return process.env.NODE_ENV === 'production' || isHostedDeploymentRuntime();
}

/**
 * Preview tokens (activation/verification/reset links returned in JSON when SMTP
 * is absent) are strictly limited to local developer environments.
 */
export function isLocalDevelopmentRuntime(): boolean {
  if (process.env.NODE_ENV !== 'development') {
    return false;
  }
  if (process.env.VERCEL || process.env.RAILWAY_PUBLIC_DOMAIN) {
    return false;
  }
  if (process.env.RAILWAY_ENVIRONMENT || process.env.FLY_APP_NAME) {
    return false;
  }
  return true;
}
