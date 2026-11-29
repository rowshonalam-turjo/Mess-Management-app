import 'dotenv/config';
import express from 'express';
import { createServer } from 'node:http';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import { adminAuth } from './src/lib/firebase-admin.ts';
import type { ChatWsEvent } from './src/types/mess.ts';
import { classifyAuthMiddlewareError } from './src/utils/authToken.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface RoomClient {
  ws: WebSocket;
  uid: string;
  memberId: string;
  memberName: string;
}

const messChatRooms = new Map<string, Set<RoomClient>>();

function getOnlineMemberIds(messId: string): string[] {
  const room = messChatRooms.get(messId);
  if (!room) return [];
  const ids = new Set<string>();
  for (const client of room) {
    if (client.ws.readyState === WebSocket.OPEN) {
      ids.add(client.memberId);
    }
  }
  return Array.from(ids);
}

function broadcastToMessRoom(messId: string, payload: ChatWsEvent, excludeWs?: WebSocket) {
  const room = messChatRooms.get(messId);
  if (!room) return;
  const serialized = JSON.stringify(payload);
  for (const client of room) {
    if (excludeWs && client.ws === excludeWs) continue;
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(serialized);
    }
  }
}

async function startServer() {
  const app = express();
  const httpServer = createServer(app);
  const wss = new WebSocketServer({ server: httpServer, path: '/ws/chat' });
  const PORT = Number(process.env.PORT) || 3000;

  // Ephemeral real-time chat presence & typing WebSocket (verified via Firebase ID token)
  wss.on('connection', async (ws, req) => {
    let clientRecord: RoomClient | null = null;
    let joinedMessId: string | null = null;

    try {
      const requestUrl = new URL(req.url ?? '', 'http://localhost');
      const token = requestUrl.searchParams.get('token') ?? '';
      const messIdRaw = (requestUrl.searchParams.get('messId') ?? '').trim().slice(0, 128);
      const memberIdRaw = (requestUrl.searchParams.get('memberId') ?? '').trim().slice(0, 64);
      const nameRaw = (requestUrl.searchParams.get('name') ?? 'Housemate').trim().slice(0, 80) || 'Housemate';

      if (!token || !messIdRaw || !memberIdRaw || !/^[a-zA-Z0-9_-]+$/.test(messIdRaw)) {
        ws.close(4401, 'Unauthorized');
        return;
      }

      const decodedToken = await adminAuth.verifyIdToken(token);
      if (ws.readyState !== WebSocket.OPEN) return;

      joinedMessId = messIdRaw;
      clientRecord = {
        ws,
        uid: decodedToken.uid,
        memberId: memberIdRaw,
        memberName: nameRaw,
      };

      let room = messChatRooms.get(messIdRaw);
      if (!room) {
        room = new Set();
        messChatRooms.set(messIdRaw, room);
      }
      room.add(clientRecord);

      broadcastToMessRoom(messIdRaw, {
        type: 'chat:presence',
        onlineMemberIds: getOnlineMemberIds(messIdRaw),
      });

      ws.on('message', (raw) => {
        if (!clientRecord || !joinedMessId) return;
        try {
          const parsed = JSON.parse(String(raw)) as { type?: string; isTyping?: boolean };
          if (parsed?.type === 'chat:typing') {
            broadcastToMessRoom(
              joinedMessId,
              {
                type: 'chat:typing',
                memberId: clientRecord.memberId,
                name: clientRecord.memberName,
                isTyping: Boolean(parsed.isTyping),
              },
              ws,
            );
          }
        } catch {
          // Ignore malformed WS payloads
        }
      });

      ws.on('close', () => {
        if (joinedMessId && clientRecord) {
          const currentRoom = messChatRooms.get(joinedMessId);
          if (currentRoom) {
            currentRoom.delete(clientRecord);
            if (currentRoom.size === 0) {
              messChatRooms.delete(joinedMessId);
            } else {
              broadcastToMessRoom(joinedMessId, {
                type: 'chat:presence',
                onlineMemberIds: getOnlineMemberIds(joinedMessId),
              });
            }
          }
        }
      });
    } catch (error) {
      const classified = classifyAuthMiddlewareError(error);
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close(4401, classified.isProjectMismatch ? 'Project mismatch' : 'Unauthorized');
      }
    }
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, persistence: 'firestore' });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Server startup failure:', err);
  process.exit(1);
});
