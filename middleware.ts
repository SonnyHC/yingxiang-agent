import { NextResponse } from 'next/server';

// Page and API handlers enforce authentication. These headers also cover redirects.
export function middleware() {
  const response = NextResponse.next();
  response.headers.set('Cache-Control', 'private, no-store, max-age=0, must-revalidate');
  return response;
}

export const config = { matcher: ['/workbench/:path*', '/api/:path*'] };
