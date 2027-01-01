// Sign-in with Google (PKCE) and the database, over plain fetch. The key in config.js is the
// publishable one: what a person may read or do is decided by the database, not by this file.
const C = () => window.DOTNOTE;
const STORE = "dotnote.session";
const back = () => location.origin + location.pathname.replace(/[^/]*$/, "") + (C().callback ?? "");

export class ApiError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

let session = null;
try { session = JSON.parse(localStorage.getItem(STORE)); } catch { session = null; }
const keep = (s) => {
  session = s && { access_token: s.access_token, refresh_token: s.refresh_token, expires_at: s.expires_at ?? Math.floor(Date.now() / 1000) + s.expires_in, user: { id: s.user.id, email: s.user.email } };
  if (session) localStorage.setItem(STORE, JSON.stringify(session));
  else localStorage.removeItem(STORE);
};
if (C().demoUser) session = { access_token: "demo:" + C().demoUser.id, expires_at: 4102444800, user: C().demoUser };

export const me = () => session?.user ?? null;

async function send(method, path, { body, token, profile, keepalive } = {}) {
  const headers = { apikey: C().key, "Content-Type": "application/json" };
  if (token) headers.Authorization = "Bearer " + token;
  if (profile) headers[method === "GET" ? "Accept-Profile" : "Content-Profile"] = "dotnote";
  let response;
  try {
    response = await fetch(C().url + path, { method, headers, keepalive, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, "offline", "No connection to the server.");
  }
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!response.ok) throw new ApiError(response.status, data?.code ?? data?.error_code ?? "", data?.message ?? data?.msg ?? data?.error_description ?? "The server refused.");
  return data;
}

let refreshing = null;
async function token() {
  if (!session) throw new ApiError(401, "signed-out", "Sign in first.");
  if (session.expires_at - 60 > Date.now() / 1000) return session.access_token;
  refreshing ??= send("POST", "/auth/v1/token?grant_type=refresh_token", { body: { refresh_token: session.refresh_token } })
    .then(keep)
    .catch((e) => { if (e.status >= 400 && e.status < 500) keep(null); throw e; })
    .finally(() => { refreshing = null; });
  await refreshing;
  return session.access_token;
}

const b64 = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export async function signIn() {
  const verifier = b64(crypto.getRandomValues(new Uint8Array(48)));
  const challenge = b64(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  sessionStorage.setItem("dotnote.verifier", verifier);
  if (location.hash && location.hash !== "#/signin") sessionStorage.setItem("dotnote.return", location.hash);
  location.assign(C().url + "/auth/v1/authorize?" + new URLSearchParams({
    provider: "google", redirect_to: back(), code_challenge: challenge, code_challenge_method: "s256", prompt: "select_account",
  }));
}

/** Finishes a sign-in if Google has just sent the person back. */
export async function finishSignIn() {
  const query = new URLSearchParams(location.search);
  const code = query.get("code"), problem = query.get("error_description") ?? query.get("error");
  if (!code && !problem) return null;
  const home = location.pathname.replace(/callback$/, "") + (sessionStorage.getItem("dotnote.return") ?? "");
  const verifier = sessionStorage.getItem("dotnote.verifier");
  sessionStorage.removeItem("dotnote.return");
  sessionStorage.removeItem("dotnote.verifier");
  window.history.replaceState(null, "", home);
  if (problem) return problem;
  if (!verifier) return "That sign-in was started somewhere else. Try again.";
  keep(await send("POST", "/auth/v1/token?grant_type=pkce", { body: { auth_code: code, code_verifier: verifier } }));
  return null;
}

export async function signOut() {
  if (session && !C().demoUser) {
    try { await send("POST", "/auth/v1/logout?scope=local", { token: session.access_token }); } catch { /* signed out here either way */ }
  }
  keep(null);
}

export const get = async (path) => send("GET", "/rest/v1/" + path, { token: await token(), profile: true });
export const rpc = async (name, args = {}, keepalive = false) =>
  send("POST", "/rest/v1/rpc/" + name, { body: args, token: await token(), profile: true, keepalive });
