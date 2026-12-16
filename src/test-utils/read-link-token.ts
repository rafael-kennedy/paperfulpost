// Pulls the token out of a link in a captured email body.
export function readLinkToken(text: string | undefined): string {
  const match = /#token=([^\s]+)/u.exec(text ?? '');
  if (match?.[1] === undefined) throw new TypeError(`No link token in email: ${text ?? '(no email)'}`);
  return decodeURIComponent(match[1]);
}
