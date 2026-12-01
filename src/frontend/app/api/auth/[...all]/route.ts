import { authHandler } from '../../../../../backend/auth-http';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;
export const GET = authHandler;
export const POST = authHandler;
