import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useParams, useNavigate } from "react-router-dom";
import { useSocket } from "../../context/SocketContext";
import "./VideoCall.css";
import { jwtDecode } from "jwt-decode";
import { API_URL } from "../../config/api";
import { authFetch } from "../../config/authFetch";
import { Translations } from "../../translations/translations";
import { CustomAlert } from "../common/CustomAlert";

export default function VideoCall() {
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem("theme") === "dark");
  const [language, setLanguage] = useState("ES");

  // State for pre-call language selection
  const [practiceLanguages, setPracticeLanguages] = useState([]);
  const [practiceLanguage, setPracticeLanguage] = useState("");
  const [isLanguageSelected, setIsLanguageSelected] = useState(false);

  // Waiting room state
  const [isWaiting, setIsWaiting] = useState(true);
  const [inviteSent, setInviteSent] = useState(false);
  const [authUserName, setAuthUserName] = useState("");

  const { match_id } = useParams();
  const navigate = useNavigate();
  const socket = useSocket();
  const location = useLocation();
  const selectedMatch = location.state?.selectedMatch;
  const translations = Translations;

  const localVideoRef = useRef(null);
  const remoteVideoRef = useRef(null);
  const peerRef = useRef(null);
  const localStreamRef = useRef(null);
  const recognitionRef = useRef(null);

  // States para controles de media
  const [isMicOn, setIsMicOn] = useState(true);
  const [isCameraOn, setIsCameraOn] = useState(true);

  // Refs para controlar el estado de la conexión
  const isCallerRef = useRef(false);
  const hasLocalOfferRef = useRef(false);
  const isNegotiatingRef = useRef(false);

  // ⬇️ GUARDA CUÁNDO EMPIEZA LA LLAMADA
  const callStartTimeRef = useRef(null);

  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState("");

  // Corrección gramatical (Paso 5)
  const [grammarFeedback, setGrammarFeedback] = useState(null);

  const [alertState, setAlertState] = useState({
    isOpen: false,
    message: "",
    type: "info",
  });

  const API_BACKEND = API_URL;
  const numericMatchId = useMemo(() => Number(match_id), [match_id]);

  const token = localStorage.getItem("token");
  const decoded = jwtDecode(token);
  const userId = Number(decoded.sub);

  useEffect(() => {
    const fetchPreferences = async () => {
      try {
        const res = await authFetch(
          `${API_BACKEND}/preferences/${userId}`,
          {
            headers: {
              Authorization: `Bearer ${token}`,
            },
          }
        );

        if (res.ok) {
          const data = await res.json();
          setDarkMode(!data.theme);
          localStorage.setItem("theme", !data.theme ? "dark" : "light");
          setLanguage(data.language_code || "ES");
        }
      } catch (error) {
        console.error("Error loading preferences:", error);
      }
    };

    const fetchLanguages = async () => {
      try {
        const res = await fetch(`${API_BACKEND}/languages`);
        if (!res.ok) throw new Error("Error fetching languages");
        const data = await res.json();
        setPracticeLanguages(data);
        if (data && data.length > 0) {
          setPracticeLanguage(data[0].language_code);
        }
      } catch (error) {
        console.error(error);
      }
    };

    const fetchUserName = async () => {
      try {
        const res = await authFetch(`${API_BACKEND}/users/${userId}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) {
          const data = await res.json();
          setAuthUserName(data.full_name || data.first_name || "Usuario");
        }
      } catch (err) {
        console.error("Error fetching user name:", err);
      }
    };

    fetchPreferences();
    fetchLanguages();
    fetchUserName();
  }, [userId, token, API_BACKEND]);

  const iceServers = useMemo(
    () => ({ iceServers: [{ urls: ["stun:stun.l.google.com:19302"] }] }),
    []
  );

  /* ======================================================
     Utils
  ====================================================== */
  const getMsgMatchId = (m) =>
    Number(m?.match_id ?? m?.matchId ?? m?.matchID);
  const getMsgSenderId = (m) =>
    Number(m?.sender_id ?? m?.senderId ?? m?.senderID);

  /* ======================================================
     1. Obtener Media (Cámara/Micrófono) de forma robusta
  ====================================================== */
  async function getMedia() {
    try {
      return await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    } catch (err1) {
      console.warn("Fallo al obtener video+audio:", err1);
      try {
        return await navigator.mediaDevices.getUserMedia({ video: false, audio: true });
      } catch (err2) {
        console.warn("Fallo al obtener audio:", err2);
        try {
          return await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        } catch (err3) {
          console.error("No se pudo obtener ni video ni audio", err3);
          return null;
        }
      }
    }
  }

  /* ======================================================
     2. Inicializar WebRTC
  ====================================================== */
  async function initWebRTC() {
    const stream = await getMedia();
    localStreamRef.current = stream;

    if (stream) {
      const videoTracks = stream.getVideoTracks();
      const audioTracks = stream.getAudioTracks();
      setIsCameraOn(videoTracks.length > 0 && videoTracks[0].enabled);
      setIsMicOn(audioTracks.length > 0 && audioTracks[0].enabled);
    } else {
      setIsCameraOn(false);
      setIsMicOn(false);
    }

    if (localVideoRef.current && stream) {
      localVideoRef.current.srcObject = stream;
      localVideoRef.current.muted = true;
    }

    peerRef.current = new RTCPeerConnection(iceServers);

    if (stream) {
      stream.getTracks().forEach((track) => {
        peerRef.current.addTrack(track, stream);
      });
    }

    peerRef.current.ontrack = (event) => {
      if (remoteVideoRef.current && event.streams[0]) {
        remoteVideoRef.current.srcObject = event.streams[0];
      }
    };

    peerRef.current.onicecandidate = (event) => {
      if (event.candidate) {
        socket.emit("webrtcIceCandidate", {
          matchId: numericMatchId,
          candidate: event.candidate,
        });
      }
    };
  }

  // Toggle controls
  const toggleMic = () => {
    const stream = localStreamRef.current;
    if (stream) {
      const audioTracks = stream.getAudioTracks();
      if (audioTracks.length > 0) {
        audioTracks.forEach(t => t.enabled = !t.enabled);
        setIsMicOn(audioTracks[0].enabled);
      }
    }
  };

  const toggleCamera = () => {
    const stream = localStreamRef.current;
    if (stream) {
      const videoTracks = stream.getVideoTracks();
      if (videoTracks.length > 0) {
        videoTracks.forEach(t => t.enabled = !t.enabled);
        setIsCameraOn(videoTracks[0].enabled);
      }
    }
  };

  // Helper: Crear oferta
  async function createOffer() {
    if (!peerRef.current) return;
    try {
      isNegotiatingRef.current = true;
      const offer = await peerRef.current.createOffer();
      await peerRef.current.setLocalDescription(offer);

      hasLocalOfferRef.current = true;
      socket.emit("webrtcOffer", {
        matchId: numericMatchId,
        offer: peerRef.current.localDescription
      });
    } catch (err) {
      console.error("Error creando oferta:", err);
    } finally {
      isNegotiatingRef.current = false;
    }
  }

  // Helper: Crear respuesta
  async function createAnswer() {
    if (!peerRef.current) return;
    try {
      isNegotiatingRef.current = true;
      const answer = await peerRef.current.createAnswer();
      await peerRef.current.setLocalDescription(answer);

      socket.emit("webrtcAnswer", {
        matchId: numericMatchId,
        answer: peerRef.current.localDescription,
      });
    } catch (err) {
      console.error("Error creando respuesta:", err);
    } finally {
      isNegotiatingRef.current = false;
    }
  }

  /* ======================================================
     3. Ciclo de vida: Join Room + Signal Listeners
  ====================================================== */
  useEffect(() => {
    if (!socket || !numericMatchId) return;

    // Solo inicializar WebRTC después de seleccionar idioma
    if (!isLanguageSelected) return;

    // A. Inicializar recursos locales
    initWebRTC().then(() => {
      // B. Unirse a la sala de llamada y chat
      socket.emit("joinCallRoom", { matchId: numericMatchId, userId });
      socket.emit("joinRoom", numericMatchId);

      // C. Enviar invitación al chat (solo una vez)
      if (!inviteSent) {
        socket.emit("sendCallInvite", {
          matchId: numericMatchId,
          callerName: authUserName || "Usuario",
        });
        setInviteSent(true);
      }

      callStartTimeRef.current = new Date().toISOString();
    });

    // --- Listeners de Signaling ---

    // Cuando el otro usuario se une a la sala
    socket.on("peerJoined", async () => {
      setIsWaiting(false);

      // Decidir quién es Caller basado en userId para evitar colisiones
      const imCaller = userId > (selectedMatch?.other_user_id || 0);
      isCallerRef.current = imCaller;

      if (imCaller && !hasLocalOfferRef.current) {
        await createOffer();
      }
    });

    // Recibir Oferta
    socket.on("webrtcOffer", async ({ offer }) => {
      if (!peerRef.current) return;
      setIsWaiting(false);

      await peerRef.current.setRemoteDescription(new RTCSessionDescription(offer));
      await createAnswer();
    });

    // Recibir Respuesta
    socket.on("webrtcAnswer", async ({ answer }) => {
      if (!peerRef.current) return;
      await peerRef.current.setRemoteDescription(new RTCSessionDescription(answer));
    });

    // Recibir Candidato ICE
    socket.on("webrtcIceCandidate", async ({ candidate }) => {
      if (!peerRef.current) return;
      try {
        await peerRef.current.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (err) {
        console.error("Error al agregar ICE candidate", err);
      }
    });

    // Fin de llamada
    socket.on("callEnded", () => {
      if (peerRef.current || localStreamRef.current) {
        cleanupCall();
        const t = translations[language]?.callNotifications || translations["ES"].callNotifications;
        const alertPayload = {
          isOpen: true,
          type: "success",
          message: t.callEnded
        };
        navigate('/userChat', { state: { alert: alertPayload } });
      }
    });

    // Recibir Mensajes de Chat
    const handleNewMessage = (msg) => {
      if (getMsgMatchId(msg) === numericMatchId) {
        setMessages((prev) => {
          if (prev.find((m) => m.message_id === msg.message_id)) return prev;
          return [...prev, msg];
        });
      }
    };
    socket.on("newMessage", handleNewMessage);

    // Recibir Correcciones Gramaticales de la IA
    socket.on("grammar_correction", (data) => {
      if (data.correction && data.correction.hasError) {
        setGrammarFeedback({
          original: data.originalText,
          correction: data.correction.correction,
          explanation: data.correction.explanation
        });

        setTimeout(() => {
          setGrammarFeedback(null);
        }, 10000);
      }
    });

    return () => {
      socket.off("peerJoined");
      socket.off("webrtcOffer");
      socket.off("webrtcAnswer");
      socket.off("webrtcIceCandidate");
      socket.off("callEnded");
      socket.off("grammar_correction");
      socket.off("newMessage", handleNewMessage);
      cleanupCall();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socket, numericMatchId, userId, isLanguageSelected]);

  /* ======================================================
     Cleanup on Unmount (Catches sudden navigations out)
  ====================================================== */
  useEffect(() => {
    return () => {
      if (socket && numericMatchId && userId) {
        socket.emit("endCall", { matchId: numericMatchId, userId });
      }
    };
  }, [socket, numericMatchId, userId]);

  /* ======================================================
     Web Speech API (Reconocimiento de Voz)
  ====================================================== */
  useEffect(() => {
    if (!isLanguageSelected || !practiceLanguage) return;

    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      console.warn("Tu navegador no soporta la Speech Recognition API.");
      return;
    }

    const recognition = new SpeechRecognition();
    recognition.lang = practiceLanguage;
    recognition.continuous = true;
    recognition.interimResults = false;

    recognition.onresult = (event) => {
      let finalTranscript = '';
      for (let i = event.resultIndex; i < event.results.length; ++i) {
        if (event.results[i].isFinal) {
          finalTranscript += event.results[i][0].transcript;
        }
      }

      if (finalTranscript.trim()) {
        console.log(`[🗣 Traducción en Vivo - ${practiceLanguage}]: ${finalTranscript}`);

        if (socket && numericMatchId) {
          socket.emit("transcribed_phrase", {
            matchId: numericMatchId,
            userId: userId,
            languageId: practiceLanguage,
            text: finalTranscript.trim()
          });
        }
      }
    };

    recognition.onerror = (event) => {
      if (event.error !== 'no-speech') {
        console.error("Error en reconocimiento de voz:", event.error);
      }
    };

    recognition.onend = () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.start();
        } catch (e) {
          // Ignorar
        }
      }
    };

    recognitionRef.current = recognition;

    try {
      recognition.start();
      console.log(`✅ Micrófono de IA activado y escuchando en: ${practiceLanguage}`);
    } catch (e) {
      console.error("No se pudo iniciar SpeechRecognition", e);
    }

    return () => {
      if (recognitionRef.current) {
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
        recognitionRef.current = null;
      }
    };
  }, [isLanguageSelected, practiceLanguage]);


  /* ======================================================
     Cleanup llamada
  ====================================================== */
  function cleanupCall() {
    if (peerRef.current) {
      peerRef.current.ontrack = null;
      peerRef.current.onicecandidate = null;
      peerRef.current.close();
      peerRef.current = null;
    }

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }

    if (localVideoRef.current) localVideoRef.current.srcObject = null;
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = null;

    isCallerRef.current = false;
    hasLocalOfferRef.current = false;
  }

  /* ======================================================
     ENVÍO A BACKEND (POST /call)
  ====================================================== */
  async function persistSession() {
    const now = new Date();
    const startTime =
      callStartTimeRef.current ?? new Date(now.getTime() - 60000).toISOString();
    const endTime = now.toISOString();

    if (new Date(startTime) >= new Date(endTime)) {
      console.warn("startTime >= endTime, ajustando startTime");
      callStartTimeRef.current = new Date(now.getTime() - 60000).toISOString();
    }

    const idUser2 = Number(selectedMatch?.other_user_id || selectedMatch?.id_user);

    if (!idUser2) {
      console.error("idUser2 inválido", selectedMatch);
      return;
    }

    await authFetch(`${API_BACKEND}/call`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        idUser1: userId,
        idUser2,
        startTime: callStartTimeRef.current ?? startTime,
        endTime,
        sessionNotes: "Videollamada finalizada",
      }),
    });
  }

  /* ======================================================
     Terminar llamada (botón)
  ====================================================== */
  async function endCall() {
    socket.emit("endCall", { matchId: numericMatchId, userId });

    await persistSession("completed");

    cleanupCall();
    navigate('/userChat');
  }

  /* ======================================================
     Chat
  ====================================================== */
  useEffect(() => {
    authFetch(`${API_BACKEND}/chats/${numericMatchId}`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    })
      .then((r) => r.json())
      .then((d) => setMessages(Array.isArray(d) ? d : []))
      .catch(() => setMessages([]));
  }, [numericMatchId]);

  /* ======================================================
     Cierre de pestaña
  ====================================================== */
  useEffect(() => {
    const onUnload = () => {
      socket.emit("endCall", { matchId: numericMatchId, userId });

      fetch(`${API_BACKEND}/call`, {
        method: "POST",
        keepalive: true,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          idUser1: userId,
          idUser2: Number(selectedMatch?.other_user_id || selectedMatch?.id_user),
          startTime: callStartTimeRef.current || new Date(Date.now() - 60000).toISOString(),
          endTime: new Date().toISOString()
        }),
      });

      cleanupCall();
    };

    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [numericMatchId]);

  /* ======================================================
     Chat send
  ====================================================== */
  const sendMessage = () => {
    if (!draft.trim()) return;

    socket.emit("sendMessage", {
      matchId: numericMatchId,
      senderId: userId,
      message: draft,
    });

    setDraft("");
  };

  /* ======================================================
     UI
  ====================================================== */
  return (
    <div className={darkMode ? "dark-mode" : ""}>
      {!isLanguageSelected && (
        <div className="pre-call-container" style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', zIndex: 999 }}>
          <div className="language-selection-card">
            <h2 className="pre-call-title">
              {translations[language]?.videoModule?.selectLanguage || "Selecciona el idioma a practicar"}
            </h2>
            <p className="pre-call-subtitle">
              {translations[language]?.videoModule?.selectLanguageDesc || "Esto nos ayudará a configurar el reconocimiento de voz correctamente."}
            </p>

            <select
              className="language-dropdown"
              value={practiceLanguage}
              onChange={(e) => setPracticeLanguage(e.target.value)}
            >
              {practiceLanguages.map((l) => (
                <option key={l.language_code} value={l.language_code}>
                  {l.language_name}
                </option>
              ))}
            </select>

            <div className="pre-call-actions">
              <button
                className="start-session-btn"
                onClick={() => setIsLanguageSelected(true)}
              >
                🚀 {translations[language]?.videoModule?.startSession || "Iniciar Sesión"}
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="videoCallMainContainer" style={{ display: isLanguageSelected ? 'flex' : 'none' }}>
        <div className="videoArea">
          <div className="videoWrapper">
            <video
              className="videoBox"
              ref={remoteVideoRef}
              autoPlay
              playsInline
            />

            <video
              className="pipVideo"
              ref={localVideoRef}
              autoPlay
              muted
              playsInline
            />

            {/* Waiting Room Overlay */}
            {isWaiting && (
              <div style={{
                position: 'absolute',
                top: 0, left: 0, width: '100%', height: '100%',
                display: 'flex', flexDirection: 'column',
                alignItems: 'center', justifyContent: 'center',
                backgroundColor: 'rgba(0, 0, 0, 0.7)',
                zIndex: 50, borderRadius: '12px',
              }}>
                <div style={{
                  width: '50px', height: '50px',
                  border: '4px solid rgba(255,255,255,0.2)',
                  borderTop: '4px solid #8b5cf6',
                  borderRadius: '50%',
                  animation: 'spin 1s linear infinite',
                  marginBottom: '20px',
                }} />
                <p style={{ color: 'white', fontSize: '18px', fontWeight: 'bold', marginBottom: '8px' }}>
                  {translations[language]?.videoModule?.waitingForPartner || "Esperando a tu compañero..."}
                </p>
                <p style={{ color: 'rgba(255,255,255,0.7)', fontSize: '14px', textAlign: 'center', maxWidth: '300px' }}>
                  {translations[language]?.videoModule?.waitingDesc || "Se ha enviado una invitación al chat."}
                </p>
              </div>
            )}

            {/* Controles: Mic, Cam, Colgar */}
            <div className="controlsContainer">
              <button
                className={`controlBtn ${!isMicOn ? 'off' : ''}`}
                onClick={toggleMic}
                title="Toggle Microphone"
              >
                {isMicOn ? '🎤' : '🔇'}
              </button>

              <button
                className={`controlBtn ${!isCameraOn ? 'off' : ''}`}
                onClick={toggleCamera}
                title="Toggle Camera"
              >
                {isCameraOn ? '📷' : '🚫'}
              </button>

              <button
                className="controlBtn hangupBtn"
                onClick={endCall}
                title="End Call"
              >
                🔴
              </button>
            </div>

            {/* Overlay de la corrección gramatical de la IA */}
            {grammarFeedback && (
              <div style={{
                position: 'absolute',
                bottom: '80px',
                left: '50%',
                transform: 'translateX(-50%)',
                backgroundColor: 'rgba(0, 0, 0, 0.8)',
                color: 'white',
                padding: '15px 25px',
                borderRadius: '12px',
                zIndex: 100,
                width: '80%',
                maxWidth: '600px',
                boxShadow: '0 4px 15px rgba(0,0,0,0.5)',
                borderLeft: '4px solid #f39c12'
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                  <span style={{ fontSize: '12px', fontWeight: 'bold', color: '#f39c12', textTransform: 'uppercase', letterSpacing: '1px' }}>
                    🤖 IA Correction
                  </span>
                  <button
                    onClick={() => setGrammarFeedback(null)}
                    style={{ background: 'none', border: 'none', color: 'white', cursor: 'pointer', fontSize: '16px' }}>
                    ✕
                  </button>
                </div>
                <div style={{ fontSize: '14px', marginBottom: '4px', opacity: 0.7 }}>
                  <span style={{ textDecoration: 'line-through' }}>"{grammarFeedback.original}"</span>
                </div>
                <div style={{ fontSize: '18px', fontWeight: 'bold', marginBottom: '8px' }}>
                  ✨ "{grammarFeedback.correction}"
                </div>
                <div style={{ fontSize: '14px', fontStyle: 'italic', opacity: 0.9 }}>
                  💡 {grammarFeedback.explanation}
                </div>
              </div>
            )}

          </div>
        </div>

        <div className="videoChatContainer">
          <h3 className="videoChatTitle">
            {translations[language].videoModule.chatTitle} {selectedMatch?.full_name}
          </h3>

          <div className="videoChatMessages">
            {messages.map((m) => {
              const isMe = getMsgSenderId(m) === userId;
              return (
                <div
                  key={m.message_id}
                  className={isMe ? "selfVideoMessage" : "otherVideoMessage"}
                  style={m.__pending ? { opacity: 0.6 } : undefined}
                >
                  <div className="messageMeta">
                    {isMe ? translations[language].videoModule.you : selectedMatch?.full_name}
                  </div>
                  <p>{m.message}</p>
                </div>
              );
            })}
          </div>

          <div className="videoChatInputArea">
            <input
              className="videoChatInput"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && sendMessage()}
              placeholder={translations[language].videoModule.messageInputPlaceholder}
            />
            <button className="videoChatSendBtn" onClick={sendMessage}>
              {translations[language].videoModule.sendAMessageButton}
            </button>
          </div>
        </div>
      </div>

      <CustomAlert
        isOpen={alertState.isOpen}
        onClose={() => setAlertState(prev => ({ ...prev, isOpen: false }))}
        type={alertState.type}
        message={alertState.message}
        language={language}
      />

      {/* Keyframe for spinner */}
      <style>{`
        @keyframes spin {
          0% { transform: rotate(0deg); }
          100% { transform: rotate(360deg); }
        }
      `}</style>
    </div>
  );
}
