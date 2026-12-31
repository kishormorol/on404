export interface RealtimeMessage {
  id: string;
  channel: string;
  event: string;
  data: unknown;
  timestamp: string;
}

export interface ChannelStats {
  channel: string;
  subscribers: number;
}

type ChannelListener = (msg: RealtimeMessage) => void;

export class RealtimeHub {
  private readonly channels = new Map<string, Set<ChannelListener>>();
  private seq = 0;

  publish(channel: string, event: string, data: unknown): RealtimeMessage {
    const msg: RealtimeMessage = {
      id: String(++this.seq),
      channel,
      event,
      data,
      timestamp: new Date().toISOString(),
    };

    const targets = [this.channels.get(channel), this.channels.get('*')];
    for (const set of targets) {
      if (!set) continue;
      for (const listener of set) {
        try {
          listener(msg);
        } catch {
          // ignore broken subscriber callback
        }
      }
    }
    return msg;
  }

  subscribe(channel: string, listener: ChannelListener): () => void {
    let set = this.channels.get(channel);
    if (!set) {
      set = new Set();
      this.channels.set(channel, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
      if (set && set.size === 0) {
        this.channels.delete(channel);
      }
    };
  }

  createSseResponse(channel: string, signal?: AbortSignal): Response {
    const encoder = new TextEncoder();
    let unsubscribe: (() => void) | null = null;
    let heartbeat: ReturnType<typeof setInterval> | null = null;

    const cleanup = () => {
      if (heartbeat) {
        clearInterval(heartbeat);
        heartbeat = null;
      }
      if (unsubscribe) {
        unsubscribe();
        unsubscribe = null;
      }
    };

    const stream = new ReadableStream<Uint8Array>({
      start: (controller) => {
        const safeEnqueue = (chunk: string) => {
          try {
            controller.enqueue(encoder.encode(chunk));
          } catch {
            cleanup();
          }
        };

        safeEnqueue(`event: connected\ndata: ${JSON.stringify({ channel, ok: true })}\n\n`);

        unsubscribe = this.subscribe(channel, (msg) => {
          safeEnqueue(
            `id: ${msg.id}\nevent: ${msg.event}\ndata: ${JSON.stringify(msg.data)}\n\n`,
          );
        });

        heartbeat = setInterval(() => {
          safeEnqueue(': ping\n\n');
        }, 20_000);
        // Do not keep Node event loop alive purely for SSE keepalive timers
        if (typeof heartbeat.unref === 'function') heartbeat.unref();

        signal?.addEventListener('abort', () => {
          cleanup();
          try {
            controller.close();
          } catch {
            // already closed
          }
        });
      },
      cancel: () => {
        cleanup();
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-on404-channel': channel,
      },
    });
  }

  getChannelStats(): ChannelStats[] {
    return Array.from(this.channels.entries())
      .map(([channel, set]) => ({ channel, subscribers: set.size }))
      .sort((a, b) => a.channel.localeCompare(b.channel));
  }
}
