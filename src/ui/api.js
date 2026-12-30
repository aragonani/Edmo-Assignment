export async function request(route, method = 'GET', data) {
  const res = await fetch('/api/' + route, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Edmo-Client': 'planner' },
    body: data && JSON.stringify(data),
  }).catch(() => { throw new Error('Connection lost. Check your network and retry.'); });
  if (route !== 'session' && [401, 403].includes(res.status)) {
    window.location.replace('/');
    throw new Error('Your access has changed. Sign in again.');
  }
  if (res.status === 204) return;
  const result = await res.json();
  if (!res.ok) {
    const error = new Error(result.error || 'Request failed. Please retry.');
    error.status = res.status;
    error.fields = result.fields;
    error.issues = result.issues;
    throw error;
  }
  return result;
}
