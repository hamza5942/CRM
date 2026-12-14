import { API_BASE_URL } from '@/lib/api';

export const runtime = 'nodejs';

export async function POST(request) {
  const targetUrl = `${API_BASE_URL}/api/attendance/biometric-sync`;

  try {
    const upstreamResponse = await fetch(targetUrl, {
      method: 'POST',
      headers: {
        'content-type': request.headers.get('content-type') || 'application/json',
        'x-bridge-secret': request.headers.get('x-bridge-secret') || '',
      },
      body: await request.arrayBuffer(),
      cache: 'no-store',
    });

    return new Response(upstreamResponse.body, {
      status: upstreamResponse.status,
      headers: {
        'content-type': upstreamResponse.headers.get('content-type') || 'application/json',
      },
    });
  } catch (error) {
    console.error('Biometric attendance proxy failed:', error);
    return Response.json(
      { success: false, message: 'Could not reach the attendance backend' },
      { status: 502 }
    );
  }
}
