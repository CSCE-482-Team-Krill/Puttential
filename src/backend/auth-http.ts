/**
 * `/api/auth/*`: Better Auth's own endpoints (sign-up, sign-in, Google
 * callback, email verification, password reset, sign-out). Better Auth checks
 * the Origin header, rate limits and returns its own JSON errors; this wrapper
 * only turns a configuration failure into a clear 503.
 */
export async function authHandler(request: Request): Promise<Response> {
  try {
    const { getAuth } = await import('./auth');
    return await getAuth().handler(request);
  } catch (error) {
    console.error('Account service unavailable', {
      type: error instanceof Error ? error.name : 'UnknownError',
    });
    return Response.json(
      {
        code: 'ACCOUNT_SERVICE_UNAVAILABLE',
        message: 'Accounts are unavailable right now. Guest play still works.',
      },
      { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '5' } },
    );
  }
}
