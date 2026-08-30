import { isAuthEnabled } from "./cognito-config";
import {
  beginHostedLogin,
  beginHostedLogout,
  clearCognitoSession,
  completeHostedLogin,
  restoreCognitoSession,
} from "./cognito-oidc";

export { isAuthEnabled };

export async function restoreAuthSession(): Promise<string | null> {
  if (!isAuthEnabled()) {
    return null;
  }
  return restoreCognitoSession();
}

export async function beginAppLogin(): Promise<void> {
  await beginHostedLogin();
}

export async function completeAppLogin(search: string): Promise<string> {
  return completeHostedLogin(search);
}

export function clearAuthSession(): void {
  clearCognitoSession();
}

export async function logoutApp(): Promise<void> {
  await beginHostedLogout();
}
