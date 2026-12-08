import { tokenRequest } from "../gsc";
import { appUrl } from "../settings";

/** Tauscht einen Google-Login-Code gegen Tokens (ohne sie als Search-Console-Zugang zu speichern). */
export const exchangeCodeRaw = (code: string) => tokenRequest({ code, grant_type: "authorization_code", redirect_uri: `${appUrl()}/api/google/callback` });
