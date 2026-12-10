/**
 * Єдине джерело правди для публічного базового URL застосунку.
 */
export function getAppUrl(): string {
  return (
    process.env.APP_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    "https://budget-pwa.vercel.app"
  ).replace(/\/+$/, "");
}
