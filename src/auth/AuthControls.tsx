import { LogIn, LogOut, User } from "lucide-react";
import { formatDufsErrorMessage, type DufsClient } from "../api/dufsClient";
import { useWorkbenchState, type WorkbenchStore } from "../state/workbenchStore";

export async function sendLogoutXhr(client: DufsClient, dirHref: string, user: string | null): Promise<void> {
  const url = client.dirUrl(dirHref);
  if (typeof XMLHttpRequest !== "undefined" && user) {
    await new Promise<void>((resolve) => {
      const xhr = new XMLHttpRequest();
      xhr.open("LOGOUT", url, true, user);
      xhr.onload = () => resolve();
      xhr.onerror = () => resolve();
      xhr.send();
    });
    return;
  }
  await client.logout();
}

export function AuthControls({ store }: { store: WorkbenchStore }) {
  const state = useWorkbenchState(store);
  if (!state.directory.auth) return null;

  const handleLogin = async () => {
    try {
      await store.client.checkAuth(true, state.directory.href);
    } catch (err) {
      // 401 when user cancels browser prompt is expected; surface other errors
      if ((err as { status?: number })?.status !== 401) {
        store.setErrorBanner(formatDufsErrorMessage(err));
      }
    }
    store.clearTreeCache({ skipDir: state.directory.href });
    await store.refresh();
  };

  const handleLogout = async () => {
    try {
      await sendLogoutXhr(store.client, state.directory.href, state.directory.user);
    } catch {
      // Ignore expected 401 from LOGOUT
    }
    store.clearTreeCache({ skipDir: state.directory.href });
    await store.refresh();
  };

  return (
    <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      {state.directory.user ? (
        <>
          <span
            data-testid="auth-user-badge"
            style={{ display: "inline-flex", alignItems: "center", gap: 4, color: "var(--ink-primary)" }}
          >
            <User size={11} />
            <span>{state.directory.user}</span>
          </span>
          <button
            type="button"
            className="wb-btn"
            data-testid="auth-logout-btn"
            style={{ height: 20, padding: "0 7px", fontSize: 11 }}
            onClick={() => void handleLogout()}
          >
            <LogOut size={11} />
            <span>Logout</span>
          </button>
        </>
      ) : (
        <button
          type="button"
          className="wb-btn"
          data-testid="auth-login-btn"
          style={{ height: 20, padding: "0 7px", fontSize: 11 }}
          onClick={() => void handleLogin()}
        >
          <LogIn size={11} />
          <span>Login</span>
        </button>
      )}
    </div>
  );
}
