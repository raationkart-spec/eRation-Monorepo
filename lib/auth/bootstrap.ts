export interface BootstrapAdminConfig {
  email: string;
  password: string;
}

/**
 * Validates whether an admin password meets production strength requirements.
 * Rejects default/insecure passwords and values shorter than 8 characters.
 */
export function isStrongAdminPassword(password: string): boolean {
  if (!password || typeof password !== "string") return false;
  const trimmed = password.trim();
  if (trimmed.length < 8) return false;

  const insecureDefaults = [
    "admin123",
    "admin",
    "password",
    "12345678",
    "quickcart123",
    "admin@quickcart.com",
    "admin@semart.in",
    "administrator",
  ];
  if (insecureDefaults.includes(trimmed.toLowerCase())) {
    return false;
  }
  return true;
}

/**
 * Resolves bootstrap administrator credentials safely.
 *
 * IN PRODUCTION (NODE_ENV === 'production'):
 * Bootstrap admin credentials are STRICTLY DISABLED unless both `ADMIN_EMAIL`
 * and a strong, non-default `ADMIN_PASSWORD` (>= 8 chars, not 'admin123')
 * are explicitly configured in the server environment.
 * Production NEVER falls back to default 'admin@semart.in' / 'admin123'.
 *
 * IN DEVELOPMENT / TEST (NODE_ENV !== 'production'):
 * Falls back to convenience defaults 'admin@semart.in' / 'admin123'
 * only when environment variables are not set.
 */
export function getBootstrapAdminCredentials(
  env: NodeJS.ProcessEnv = process.env
): BootstrapAdminConfig | null {
  const isProd = env.NODE_ENV === "production";
  const rawEmail = env.ADMIN_EMAIL;
  const rawPassword = env.ADMIN_PASSWORD;

  if (isProd) {
    if (!rawEmail || !rawPassword) {
      return null;
    }
    const cleanEmail = rawEmail.toLowerCase().trim();
    const cleanPassword = rawPassword.trim();

    if (!cleanEmail || !cleanEmail.includes("@")) {
      return null;
    }

    if (!isStrongAdminPassword(cleanPassword)) {
      return null;
    }

    return {
      email: cleanEmail,
      password: cleanPassword,
    };
  }

  // Development / Test environments
  const devEmail = (rawEmail || "admin@semart.in").toLowerCase().trim();
  const devPassword = rawPassword || "admin123";

  return {
    email: devEmail,
    password: devPassword,
  };
}
