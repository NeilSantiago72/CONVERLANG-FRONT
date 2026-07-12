import { createContext, useContext, useEffect, useState } from "react";
import { io } from "socket.io-client";
import { API_URL } from "../config/api";
import { jwtDecode } from "jwt-decode";

const SocketContext = createContext(null);

export function SocketProvider({ children }) {
  const [socket, setSocket] = useState(null);
  const API_BACKEND = API_URL;

  useEffect(() => {
    let currentSocket = null;
    let fallbackInterval = null;

    const connectSocket = () => {
      const token = localStorage.getItem("token");
      if (!token) return;

      if (currentSocket && currentSocket.connected) {
        if (fallbackInterval) clearInterval(fallbackInterval);
        return;
      }

      console.log("Token detectado, inicializando socket...");

      const newSocket = io(`${API_BACKEND}`, {
        transports: ["websocket"],
        auth: { token }
      });

      newSocket.on("connect", () => {
        currentSocket = newSocket;
        setSocket(newSocket);
        if (fallbackInterval) clearInterval(fallbackInterval);

        try {
          const decoded = jwtDecode(token);
          const userId = Number(decoded.sub);
          newSocket.emit("joinNotifications", userId);
        } catch (e) {
          console.error("Error decodificando token para notificaciones:", e);
        }
      });

      newSocket.on("disconnect", () => {
        currentSocket = null;
        setSocket(null);
        if (!fallbackInterval) {
          fallbackInterval = setInterval(connectSocket, 2000);
        }
      });
    };

    connectSocket();
    fallbackInterval = setInterval(connectSocket, 2000);

    return () => {
      if (fallbackInterval) clearInterval(fallbackInterval);
      if (currentSocket) currentSocket.disconnect();
    };
  }, [API_BACKEND]);

  // =====================================================
  // Heartbeat global — mantiene al usuario como "online"
  // =====================================================
  useEffect(() => {
    const sendHeartbeat = async () => {
      const token = localStorage.getItem("token");
      if (!token) return;
      try {
        await fetch(`${API_BACKEND}/auth/heartbeat`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        // silencioso
      }
    };

    sendHeartbeat();
    const hbInterval = setInterval(sendHeartbeat, 60_000);
    return () => clearInterval(hbInterval);
  }, []);

  return (
    <SocketContext.Provider value={{ socket }}>
      {children}
    </SocketContext.Provider>
  );
}

export function useSocket() {
  const ctx = useContext(SocketContext);
  return ctx?.socket;
}
