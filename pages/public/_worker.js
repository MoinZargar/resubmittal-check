/** Send every request to the real Worker. */
export default { fetch: (request, env) => env.APP.fetch(request) };
