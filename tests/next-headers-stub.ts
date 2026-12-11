/** Signed-in dashboard request, without a Worker secret, so PIN create can run in Node. */
export async function headers() {
  return new Headers({ "oai-authenticated-user-email": "delta@dashboard.local" });
}
