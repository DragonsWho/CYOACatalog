// Focus mode of the agent desk (/moderator/agent): only the work – no site header, footer or explanations. On with
// ?focus=1, off with ?focus=0; with neither, on in a narrow window (the cloud moderator's browser is 600×900).
export const AGENT_FOCUS_W = 760;

export function agentFocusOn(params: URLSearchParams): boolean {
  const f = params.get('focus');
  if (f === '1') return true;
  if (f === '0') return false;
  return typeof window !== 'undefined' && window.innerWidth <= AGENT_FOCUS_W;
}

export const isAgentDesk = (path: string) => /^\/moderator\/agent\/?$/.test(path);
