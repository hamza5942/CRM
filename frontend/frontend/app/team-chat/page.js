"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  CheckCheck,
  Download,
  FileArchive,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  LoaderCircle,
  MessageCircle,
  Paperclip,
  Search,
  Send,
  Users,
  X,
} from "lucide-react";
import { useAuth } from "../../components/AuthContext";
import { API_BASE_URL, apiRequest } from "../../lib/api";
import { emitChatEvent, useChatRealtime } from "../../lib/realtime";

const KARACHI_TIME_ZONE = "Asia/Karachi";
const TIME_FORMATTER = new Intl.DateTimeFormat("en-PK", {
  timeZone: KARACHI_TIME_ZONE,
  hour: "numeric",
  minute: "2-digit",
});
const DAY_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: KARACHI_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function dateKey(value) {
  const parts = Object.fromEntries(DAY_FORMATTER.formatToParts(new Date(value)).map(({ type, value: part }) => [type, part]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function dateDivider(value) {
  const key = dateKey(value);
  const today = dateKey(new Date());
  const yesterdayDate = new Date(Date.now() - 24 * 60 * 60 * 1000);
  if (key === today) return "Today";
  if (key === dateKey(yesterdayDate)) return "Yesterday";
  return new Intl.DateTimeFormat("en-PK", {
    timeZone: KARACHI_TIME_ZONE,
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(value));
}

function initials(name = "") {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0] || "").join("").toUpperCase() || "U";
}

function formatSize(value = 0) {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function previewText(conversation) {
  const last = conversation.lastMessage;
  if (!last) return conversation.type === "general" ? "Start a conversation with the team" : conversation.email;
  if (last.text) return last.text;
  if (last.attachmentType === "image") return "Photo";
  if (last.attachmentType === "pdf") return "PDF document";
  if (last.attachmentType === "archive") return "File attachment";
  return "Document attachment";
}

function attachmentIcon(category) {
  if (category === "image") return <ImageIcon className="h-5 w-5" />;
  if (category === "archive") return <FileArchive className="h-5 w-5" />;
  if (category === "document") return <FileSpreadsheet className="h-5 w-5" />;
  return <FileText className="h-5 w-5" />;
}

async function fetchAttachment(url, token) {
  const response = await fetch(new URL(url, API_BASE_URL).toString(), {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new Error("Could not load this attachment.");
  return URL.createObjectURL(await response.blob());
}

function ChatImage({ attachment, token, onZoom }) {
  const [src, setSrc] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    let objectUrl = "";
    fetchAttachment(attachment.url, token)
      .then((url) => {
        objectUrl = url;
        if (alive) setSrc(url);
        else URL.revokeObjectURL(url);
      })
      .catch(() => { if (alive) setFailed(true); });
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [attachment.url, token]);

  if (failed) return <p className="rounded-xl bg-black/5 px-3 py-2 text-xs text-slate-500">Image is unavailable.</p>;
  if (!src) return <div className="flex h-36 w-52 items-center justify-center rounded-xl bg-slate-100"><LoaderCircle className="h-5 w-5 animate-spin text-slate-400" /></div>;
  return (
    <button className="block overflow-hidden rounded-xl text-left" onClick={() => onZoom(src)} type="button">
      <img alt={attachment.originalName} className="max-h-72 max-w-[min(17rem,65vw)] object-cover" src={src} />
    </button>
  );
}

function ChatAttachment({ attachment, token }) {
  const [downloading, setDownloading] = useState(false);
  const download = async () => {
    setDownloading(true);
    try {
      const objectUrl = await fetchAttachment(attachment.url, token);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = attachment.originalName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(objectUrl);
    } catch (error) {
      window.alert(error.message || "Could not download this file.");
    } finally {
      setDownloading(false);
    }
  };
  return (
    <div className="flex min-w-0 max-w-[min(22rem,70vw)] items-center gap-3 rounded-xl border border-slate-200 bg-white/80 p-3 text-slate-700">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
        {attachmentIcon(attachment.category)}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-semibold">{attachment.originalName}</span>
        <span className="mt-0.5 block text-[11px] text-slate-500">{formatSize(attachment.size)} · {attachment.category.toUpperCase()}</span>
      </span>
      <button
        aria-label={`Download ${attachment.originalName}`}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-indigo-600 disabled:opacity-50"
        disabled={downloading}
        onClick={download}
        type="button"
      >
        {downloading ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
      </button>
    </div>
  );
}

export default function TeamChatPage() {
  const { session } = useAuth();
  const token = session?.token;
  const [conversations, setConversations] = useState([]);
  const [activeConversation, setActiveConversation] = useState(null);
  const [messages, setMessages] = useState([]);
  const [onlineEmails, setOnlineEmails] = useState([]);
  const [search, setSearch] = useState("");
  const [text, setText] = useState("");
  const [pendingFile, setPendingFile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [typingName, setTypingName] = useState("");
  const [dragging, setDragging] = useState(false);
  const [zoomImage, setZoomImage] = useState("");
  const [showChatOnMobile, setShowChatOnMobile] = useState(true);
  const feedRef = useRef(null);
  const composerRef = useRef(null);
  const typingTimer = useRef(null);
  const outgoingTypingTimer = useRef(null);
  const isTypingSent = useRef(false);
  const dragDepth = useRef(0);

  const refreshConversations = useCallback(async () => {
    if (!token) return null;
    const data = await apiRequest("chat/conversations", { token });
    setConversations(data.conversations || []);
    setOnlineEmails(data.onlineEmails || []);
    return data.conversations || [];
  }, [token]);

  const loadMessages = useCallback(async (conversationId) => {
    if (!token || !conversationId) return;
    const data = await apiRequest(`chat/messages/${conversationId}`, { token });
    setMessages(data.messages || []);
    await refreshConversations().catch(() => {});
  }, [refreshConversations, token]);

  useEffect(() => {
    let alive = true;
    if (!token) return () => { alive = false; };
    setLoading(true);
    apiRequest("chat/conversations", { token })
      .then((data) => {
        if (!alive) return;
        const list = data.conversations || [];
        setConversations(list);
        setOnlineEmails(data.onlineEmails || []);
        const general = list.find((item) => item.type === "general");
        if (general) {
          setActiveConversation(general);
          setShowChatOnMobile(true);
          return loadMessages(general.id);
        }
        return undefined;
      })
      .catch((loadError) => { if (alive) setError(loadError.message || "Could not open Team Chat."); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [loadMessages, token]);

  const handleRealtime = useCallback((event) => {
    if (event.eventName === "chat:online_users") {
      setOnlineEmails(event.emails || []);
      return;
    }
    if (event.eventName === "chat:typing" && String(event.conversationId) === String(activeConversation?.id)) {
      setTypingName(event.senderName || "Someone");
      clearTimeout(typingTimer.current);
      typingTimer.current = setTimeout(() => setTypingName(""), 2500);
      return;
    }
    if (event.eventName === "chat:stop_typing" && String(event.conversationId) === String(activeConversation?.id)) {
      setTypingName("");
      return;
    }
    if (event.eventName === "chat:read" && String(event.conversationId) === String(activeConversation?.id)) {
      if (event.readerEmail !== session?.email?.toLowerCase()) void loadMessages(activeConversation.id);
      return;
    }
    if (event.eventName === "chat:new_message") {
      void refreshConversations().catch(() => {});
      if (String(event.conversationId) === String(activeConversation?.id)) {
        void loadMessages(activeConversation.id);
      }
    }
  }, [activeConversation, loadMessages, refreshConversations, session?.email]);

  useChatRealtime(token, activeConversation?.id, handleRealtime);

  useEffect(() => {
    const feed = feedRef.current;
    if (feed) feed.scrollTop = feed.scrollHeight;
  }, [messages]);

  useEffect(() => () => {
    clearTimeout(typingTimer.current);
    clearTimeout(outgoingTypingTimer.current);
    if (isTypingSent.current && activeConversation?.id) {
      emitChatEvent(token, "chat:stop_typing", { conversationId: activeConversation.id });
    }
  }, [activeConversation?.id, token]);

  const employeeConversations = useMemo(() => conversations.filter((item) => item.type === "direct"), [conversations]);
  const generalConversation = conversations.find((item) => item.type === "general");
  const filteredEmployees = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return employeeConversations;
    return employeeConversations.filter((item) => `${item.name} ${item.email}`.toLowerCase().includes(term));
  }, [employeeConversations, search]);
  const totalUnread = conversations.reduce((sum, item) => sum + (Number(item.unreadCount) || 0), 0);

  const chooseConversation = async (item) => {
    setError("");
    setTypingName("");
    setShowChatOnMobile(true);
    try {
      let selected = item;
      if (item.type === "direct" && !item.id) {
        const data = await apiRequest("chat/direct", {
          token,
          method: "POST",
          body: JSON.stringify({ targetEmail: item.email }),
        });
        selected = { ...item, id: data.conversation._id, type: "direct" };
        await refreshConversations();
      }
      setActiveConversation(selected);
      await loadMessages(selected.id);
    } catch (selectError) {
      setError(selectError.message || "Could not open this conversation.");
    }
  };

  const selectFile = (file) => {
    if (!file) return;
    setError("");
    if (file.size > 15 * 1024 * 1024) {
      setError("File size exceeds the 15 MB limit.");
      return;
    }
    setPendingFile(file);
  };

  const onPaste = (event) => {
    const image = [...(event.clipboardData?.items || [])]
      .filter((item) => item.type.startsWith("image/"))
      .map((item) => item.getAsFile())
      .find(Boolean);
    if (image) {
      event.preventDefault();
      const extension = image.type === "image/jpeg" ? "jpg" : image.type.split("/")[1] || "png";
      selectFile(new File([image], `clipboard-image-${Date.now()}.${extension}`, { type: image.type || "image/png" }));
    }
  };

  const sendMessage = async () => {
    if (!activeConversation?.id || (!text.trim() && !pendingFile) || sending) return;
    setSending(true);
    setError("");
    try {
      let response;
      if (pendingFile) {
        const formData = new FormData();
        formData.append("conversationId", activeConversation.id);
        if (text.trim()) formData.append("text", text.trim());
        formData.append("file", pendingFile);
        response = await fetch(`${API_BASE_URL}/api/chat/messages`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
          body: formData,
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || data.message || "Message could not be sent.");
        setMessages((current) => current.some((item) => item._id === data.message._id) ? current : [...current, data.message]);
      } else {
        const data = await apiRequest("chat/messages", {
          token,
          method: "POST",
          body: JSON.stringify({ conversationId: activeConversation.id, text: text.trim() }),
        });
        setMessages((current) => current.some((item) => item._id === data.message._id) ? current : [...current, data.message]);
      }
      setText("");
      setPendingFile(null);
      clearTimeout(outgoingTypingTimer.current);
      isTypingSent.current = false;
      emitChatEvent(token, "chat:stop_typing", { conversationId: activeConversation.id });
      if (composerRef.current) composerRef.current.style.height = "44px";
      await refreshConversations();
    } catch (sendError) {
      setError(sendError.message || "Message could not be sent.");
    } finally {
      setSending(false);
    }
  };

  const handleTextChange = (event) => {
    const value = event.target.value;
    setText(value);
    event.target.style.height = "44px";
    event.target.style.height = `${Math.min(event.target.scrollHeight, 140)}px`;
    if (value.trim() && activeConversation?.id) {
      if (!isTypingSent.current) {
        emitChatEvent(token, "chat:typing", { conversationId: activeConversation.id });
        isTypingSent.current = true;
      }
      clearTimeout(outgoingTypingTimer.current);
      outgoingTypingTimer.current = setTimeout(() => {
        emitChatEvent(token, "chat:stop_typing", { conversationId: activeConversation.id });
        isTypingSent.current = false;
      }, 1200);
    } else if (activeConversation?.id) {
      clearTimeout(outgoingTypingTimer.current);
      emitChatEvent(token, "chat:stop_typing", { conversationId: activeConversation.id });
      isTypingSent.current = false;
    }
  };

  const handleDragEnter = (event) => {
    event.preventDefault();
    dragDepth.current++;
    setDragging(true);
  };
  const handleDragLeave = (event) => {
    event.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  };
  const handleDrop = (event) => {
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    selectFile(event.dataTransfer.files?.[0]);
  };

  const activeOnline = activeConversation?.type === "direct" && onlineEmails.includes(activeConversation.email);

  return (
    <section className="flex h-[calc(100vh-8rem)] min-h-[600px] flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
      <header className="flex shrink-0 items-center justify-between border-b border-slate-200 px-5 py-4 sm:px-6">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600"><MessageCircle className="h-5 w-5" /></span>
          <div>
            <h1 className="text-lg font-semibold text-slate-900">Team Chat</h1>
            <p className="text-xs text-slate-500">Conversations with your active CRM team</p>
          </div>
        </div>
        {totalUnread > 0 && <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">{totalUnread} unread</span>}
      </header>

      <div className="relative grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[330px_minmax(0,1fr)]">
        <aside className={`${showChatOnMobile ? "hidden" : "flex"} min-h-0 flex-col border-r border-slate-200 bg-white lg:flex`}>
          <div className="border-b border-slate-100 p-4">
            <label className="flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 text-slate-400 focus-within:border-indigo-300 focus-within:bg-white">
              <Search className="h-4 w-4 shrink-0" />
              <input className="min-w-0 flex-1 bg-transparent text-sm text-slate-700 outline-none placeholder:text-slate-400" onChange={(event) => setSearch(event.target.value)} placeholder="Search name or email" value={search} />
            </label>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {generalConversation && (
              <button
                className={`mb-2 flex w-full items-center gap-3 rounded-2xl border p-3 text-left transition ${activeConversation?.type === "general" ? "border-indigo-200 bg-indigo-50" : "border-transparent hover:bg-slate-50"}`}
                onClick={() => chooseConversation(generalConversation)}
                type="button"
              >
                <span className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-white"><Users className="h-5 w-5" /><span className="absolute -right-0.5 -bottom-0.5 h-3 w-3 rounded-full border-2 border-white bg-emerald-500" /></span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2"><span className="truncate text-sm font-semibold text-slate-900">All Employees</span><span className="text-[10px] text-slate-400">GROUP</span></span>
                  <span className="mt-1 block truncate text-xs text-slate-500">{previewText(generalConversation)}</span>
                  <span className="mt-1 block text-[10px] text-slate-400">{generalConversation.memberCount || 0} active members</span>
                </span>
                {generalConversation.unreadCount > 0 && <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-emerald-500 px-1 text-[10px] font-bold text-white">{generalConversation.unreadCount}</span>}
              </button>
            )}

            <p className="px-3 pb-2 pt-3 text-[10px] font-semibold tracking-[0.16em] text-slate-400 uppercase">Active teammates</p>
            {loading ? (
              <div className="flex justify-center py-8"><LoaderCircle className="h-5 w-5 animate-spin text-indigo-500" /></div>
            ) : filteredEmployees.length === 0 ? (
              <p className="px-3 py-6 text-center text-xs text-slate-400">No active teammates found.</p>
            ) : filteredEmployees.map((person) => (
              <button
                className={`mb-1 flex w-full items-center gap-3 rounded-2xl border p-3 text-left transition ${activeConversation?.type === "direct" && activeConversation.email === person.email ? "border-indigo-200 bg-indigo-50" : "border-transparent hover:bg-slate-50"}`}
                key={person.email}
                onClick={() => chooseConversation(person)}
                type="button"
              >
                <span className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-bold text-slate-600">{initials(person.name)}{onlineEmails.includes(person.email) && <span className="absolute right-0 bottom-0 h-3 w-3 rounded-full border-2 border-white bg-emerald-500" />}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2"><span className="truncate text-sm font-semibold text-slate-900">{person.name}</span>{person.lastMessage?.createdAt && <span className="shrink-0 text-[10px] text-slate-400">{TIME_FORMATTER.format(new Date(person.lastMessage.createdAt))}</span>}</span>
                  <span className="mt-1 block truncate text-xs text-slate-500">{previewText(person)}</span>
                </span>
                {person.unreadCount > 0 && <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-emerald-500 px-1 text-[10px] font-bold text-white">{person.unreadCount}</span>}
              </button>
            ))}
          </div>
        </aside>

        <main
          className={`${showChatOnMobile ? "flex" : "hidden"} relative min-h-0 min-w-0 flex-col bg-[#f3f7f9] lg:flex`}
          onDragEnter={handleDragEnter}
          onDragLeave={handleDragLeave}
          onDragOver={(event) => event.preventDefault()}
          onDrop={handleDrop}
        >
          {activeConversation ? (
            <>
              <header className="flex min-h-[72px] shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-4 sm:px-6">
                <button aria-label="Back to conversations" className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 lg:hidden" onClick={() => setShowChatOnMobile(false)} type="button"><ArrowLeft className="h-4 w-4" /></button>
                <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${activeConversation.type === "general" ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-600"}`}>
                  {activeConversation.type === "general" ? <Users className="h-5 w-5" /> : <span className="text-xs font-bold">{initials(activeConversation.name)}</span>}
                </span>
                <div className="min-w-0 flex-1">
                  <h2 className="truncate text-sm font-semibold text-slate-900">{activeConversation.type === "general" ? "All Employees" : activeConversation.name}</h2>
                  <p className="truncate text-xs text-slate-500">
                    {typingName ? `${typingName} is typing…` : activeConversation.type === "general"
                      ? `${activeConversation.memberCount || generalConversation?.memberCount || 0} active members`
                      : <span className="inline-flex items-center gap-1.5">{activeOnline ? <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> : <span className="h-1.5 w-1.5 rounded-full bg-slate-300" />}{activeOnline ? "Online" : "Offline"} · {activeConversation.email}</span>}
                  </p>
                </div>
                {activeConversation.type === "general" && <span className="hidden items-center gap-1.5 rounded-full bg-indigo-50 px-2.5 py-1 text-[10px] font-semibold text-indigo-700 sm:inline-flex"><Users className="h-3 w-3" /> Team group</span>}
              </header>

              <div className="relative min-h-0 flex-1 overflow-y-auto px-3 py-5 sm:px-6" ref={feedRef}>
                {messages.length === 0 ? (
                  <div className="flex h-full min-h-56 flex-col items-center justify-center text-center">
                    <span className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-white text-indigo-500 shadow-sm"><MessageCircle className="h-6 w-6" /></span>
                    <p className="text-sm font-semibold text-slate-700">No messages yet</p>
                    <p className="mt-1 max-w-xs text-xs text-slate-500">Send a message to start the conversation.</p>
                  </div>
                ) : (
                  <div className="mx-auto flex max-w-4xl flex-col gap-2">
                    {messages.map((message, index) => {
                      const own = message.senderEmail === session?.email?.toLowerCase();
                      const previous = messages[index - 1];
                      const showDivider = !previous || dateKey(previous.createdAt) !== dateKey(message.createdAt);
                      return (
                        <div key={message._id}>
                          {showDivider && <div className="my-4 flex justify-center"><span className="rounded-full border border-slate-200 bg-white/90 px-3 py-1 text-[10px] font-medium text-slate-500 shadow-sm">{dateDivider(message.createdAt)}</span></div>}
                          <div className={`flex items-end gap-2 ${own ? "justify-end" : "justify-start"}`}>
                            {!own && <span className="mb-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white text-[9px] font-bold text-slate-500 shadow-sm">{initials(message.senderName)}</span>}
                            <div className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 shadow-sm sm:max-w-[76%] ${own ? "rounded-br-md bg-indigo-600 text-white" : "rounded-bl-md border border-slate-200 bg-white text-slate-800"}`}>
                              {!own && activeConversation.type === "general" && <p className="mb-1 text-[10px] font-semibold text-indigo-600">{message.senderName}</p>}
                              {message.attachment?.category === "image" && <div className="mb-2"><ChatImage attachment={message.attachment} onZoom={setZoomImage} token={token} /></div>}
                              {message.attachment && message.attachment.category !== "image" && <div className="mb-2"><ChatAttachment attachment={message.attachment} token={token} /></div>}
                              {message.text && <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed">{message.text}</p>}
                              <div className={`mt-1 flex items-center justify-end gap-1 text-[9px] ${own ? "text-indigo-100" : "text-slate-400"}`}>
                                <time dateTime={message.createdAt}>{TIME_FORMATTER.format(new Date(message.createdAt))} PKT</time>
                                {own && (message.readByEmails?.length > 1 ? <CheckCheck className="h-3 w-3 text-sky-200" /> : <Check className="h-3 w-3" />)}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="shrink-0 border-t border-slate-200 bg-white px-3 py-3 sm:px-5">
                {pendingFile && (
                  <div className="mb-2 flex items-center gap-2 rounded-xl border border-indigo-100 bg-indigo-50 px-3 py-2 text-xs text-slate-700">
                    <Paperclip className="h-4 w-4 shrink-0 text-indigo-600" />
                    <span className="min-w-0 flex-1 truncate font-medium">{pendingFile.name}<span className="ml-2 font-normal text-slate-500">{formatSize(pendingFile.size)}</span></span>
                    <button aria-label="Remove attachment" className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 hover:bg-white" onClick={() => setPendingFile(null)} type="button"><X className="h-4 w-4" /></button>
                  </div>
                )}
                {error && <p className="mb-2 text-xs text-rose-600" role="alert">{error}</p>}
                <div className="flex items-end gap-2">
                  <label className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl text-slate-500 transition hover:bg-indigo-50 hover:text-indigo-600" title="Attach a file">
                    <Paperclip className="h-5 w-5" />
                    <input accept=".png,.jpg,.jpeg,.webp,.gif,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.zip,.rar" className="hidden" onChange={(event) => { selectFile(event.target.files?.[0]); event.target.value = ""; }} type="file" />
                  </label>
                  <textarea
                    className="max-h-36 min-h-11 flex-1 resize-none rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm leading-5 text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-indigo-300 focus:bg-white"
                    onChange={handleTextChange}
                    onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void sendMessage(); } }}
                    onPaste={onPaste}
                    placeholder="Write a message…"
                    ref={composerRef}
                    rows={1}
                    value={text}
                  />
                  <button
                    aria-label="Send message"
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
                    disabled={sending || (!text.trim() && !pendingFile)}
                    onClick={() => void sendMessage()}
                    type="button"
                  >
                    {sending ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                  </button>
                </div>
                <p className="mt-1.5 pl-14 text-[10px] text-slate-400">Enter to send · Shift + Enter for a new line · files up to 15 MB</p>
              </div>
            </>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center text-center text-slate-500"><MessageCircle className="mb-3 h-9 w-9 text-indigo-300" /><p className="text-sm font-semibold">Choose a conversation</p></div>
          )}

          {dragging && (
            <div className="pointer-events-none absolute inset-3 z-20 flex flex-col items-center justify-center rounded-3xl border-2 border-dashed border-indigo-400 bg-indigo-50/95 text-indigo-700">
              <Paperclip className="mb-2 h-8 w-8" /><p className="text-sm font-semibold">Drop a file to attach</p><p className="mt-1 text-xs">Images, documents, PDFs, and archives · 15 MB max</p>
            </div>
          )}
        </main>
      </div>

      {zoomImage && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/85 p-4" onClick={() => setZoomImage("")} role="presentation">
          <button aria-label="Close image preview" className="absolute top-4 right-4 flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20" onClick={() => setZoomImage("")} type="button"><X className="h-5 w-5" /></button>
          <img alt="Full size shared attachment" className="max-h-[90vh] max-w-[95vw] rounded-xl object-contain shadow-2xl" onClick={(event) => event.stopPropagation()} src={zoomImage} />
        </div>
      )}
    </section>
  );
}
