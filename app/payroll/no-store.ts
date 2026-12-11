/** Payroll responses must not be cached, and the session cookie has to survive that rewrite. */
export function payrollNoStore(response: Response): Response {
  const cookies = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
  const headers = new Headers();
  response.headers.forEach((value, key) => {
    if (key.toLowerCase() === "set-cookie") return;
    headers.append(key, value);
  });
  headers.set("Cache-Control", "private, no-store");
  headers.set("CDN-Cache-Control", "no-store");
  const next = new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  for (const cookie of cookies) next.headers.append("set-cookie", cookie);
  return next;
}
