export class HttpInputError extends Error {
  constructor(message, statusCode, options) {
    super(message, options);
    this.name = "HttpInputError";
    this.statusCode = statusCode;
  }
}

export function assertLocalJsonRequest(req) {
  const headers = req?.headers ?? {};
  const contentType = headers["content-type"];
  const mediaType = typeof contentType === "string"
    ? contentType.split(";", 1)[0].trim().toLowerCase()
    : "";
  if (mediaType !== "application/json") {
    throw new HttpInputError(
      "Content-Type application/json requis",
      415,
    );
  }

  const fetchSite = headers["sec-fetch-site"];
  if (fetchSite === "cross-site" || fetchSite === "same-site") {
    throw new HttpInputError("Origine interdite", 403);
  }

  const origin = headers.origin;
  if (origin === undefined) return;
  const host = headers.host;
  if (typeof origin !== "string" || typeof host !== "string") {
    throw new HttpInputError("Origine interdite", 403);
  }
  let expectedOrigin;
  try {
    expectedOrigin = new URL(
      `${req?.socket?.encrypted === true ? "https" : "http"}://${host}`,
    ).origin;
  } catch {
    throw new HttpInputError("Origine interdite", 403);
  }
  if (origin !== expectedOrigin) {
    throw new HttpInputError("Origine interdite", 403);
  }
}
