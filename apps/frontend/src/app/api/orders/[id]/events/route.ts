import type { NextRequest } from 'next/server';
import { trackOrder } from '@twiggy/core';
import { handleRouteError, requireUserId } from '@twiggy/backend';

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { uid } = await requireUserId(req);
    const { id } = await context.params;
    // Check ownership before opening stream (throws NOT_FOUND for foreign/missing orders).
    const initial = await trackOrder(uid, id);

    const encoder = new TextEncoder();
    let timer: ReturnType<typeof setInterval> | null = null;
    let heartbeat: ReturnType<typeof setInterval> | null = null;
    let lastStatus = initial.status;

    const stream = new ReadableStream({
      start(controller) {
        const send = (event: string, data: unknown) => {
          controller.enqueue(
            encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
          );
        };
        const closeAll = () => {
          if (timer) clearInterval(timer);
          if (heartbeat) clearInterval(heartbeat);
          try {
            controller.close();
          } catch {
            // Already closed
          }
        };

        send('status', initial);
        if (initial.status === 'DELIVERED' || initial.status === 'CANCELLED') {
          closeAll();
          return;
        }

        timer = setInterval(async () => {
          try {
            const current = await trackOrder(uid, id);
            if (current.status !== lastStatus) {
              lastStatus = current.status;
              send('status', current);
            }
            if (current.status === 'DELIVERED' || current.status === 'CANCELLED') {
              closeAll();
            }
          } catch {
            closeAll();
          }
        }, 2000);

        heartbeat = setInterval(() => {
          controller.enqueue(encoder.encode(': heartbeat\n\n'));
        }, 15_000);

        req.signal.addEventListener('abort', closeAll);
      },
      cancel() {
        if (timer) clearInterval(timer);
        if (heartbeat) clearInterval(heartbeat);
      },
    });

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
