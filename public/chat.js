const chatMessages = document.getElementById("chat-messages");
const userInput = document.getElementById("user-input");
const sendButton = document.getElementById("send-button");
const riskStatus = document.getElementById("risk-status");
const hostedNotice = document.getElementById("hosted-notice");
const startChat = document.getElementById("start-chat");
const composer = document.getElementById("composer");
const supportChoices = document.getElementById("support-choices");
const quietPanel = document.getElementById("quiet-panel");
const quietText = document.getElementById("quiet-text");
const chatActions = document.getElementById("chat-actions");
const endSupport = document.getElementById("end-support");
const disableSupport = document.getElementById("disable-support");
const endChat = document.getElementById("end-chat");
const chatError = document.getElementById("chat-error");
const choiceButtons = document.querySelectorAll("[data-choice]");

let normalHistory = [];
let hostedConsent = false;
let session;
let mode = "idle";
let pending;
let sessionEnded = false;

userInput.addEventListener("input", () => {
  userInput.style.height = "auto";
  userInput.style.height = userInput.scrollHeight + "px";
});

userInput.addEventListener("keydown", event => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    sendMessage();
  }
});

composer.addEventListener("submit", event => {
  event.preventDefault();
  sendMessage();
});

startChat.addEventListener("click", () => {
  hostedConsent = true;
  addMessageToChat("assistant", "I'm here. We can go slow.");
  updateControls();
  userInput.focus();
});

for (const button of choiceButtons) {
  button.addEventListener("click", () => requestChat({ action: "choice", choice: button.dataset.choice }));
}
disableSupport.addEventListener("click", () => requestChat({ action: "disable" }));
endChat.addEventListener("click", clearChat);

function sendMessage() {
  const message = userInput.value.trim();
  if (!message || composer.hidden || pending) return;
  const inSupport = mode === "supportive" || mode === "directive";
  requestChat({ message, messages: inSupport ? undefined : normalHistory.slice(-15) });
}

async function requestChat(payload) {
  if (!hostedConsent || pending || sessionEnded) return;
  const request = new AbortController();
  pending = request;
  setError("");
  updateControls();
  let streamedMessage;
  let displayedUserMessage;
  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hostedConsent: true, session, ...payload }),
      signal: request.signal,
    });
    if (pending !== request) return;
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      if (pending !== request) return;
      sessionEnded = response.status === 409;
      throw new Error(body.error || "The chat request failed. Please try again.");
    }

    const nextSession = response.headers.get("x-rrt-session") || undefined;
    const nextMode = response.headers.get("x-rrt-mode") || "idle";
    const contentType = response.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      const result = await response.json();
      if (pending !== request) return;
      session = nextSession;
      mode = nextMode;
      if (payload.message) {
        addMessageToChat("user", payload.message);
        clearInput();
        updateRiskStatus(response.headers.get("x-rrt-risk-level"));
      } else if (mode === "disabled") {
        updateRiskStatus("off");
      }
      if (mode === "silent") quietText.textContent = result.text || "";
      else if (result.text) addMessageToChat("assistant", result.text);
      if (result.status === "response-rejected") setError("Support couldn’t prepare a reply. You can try again or end support.");
    } else if (contentType.includes("text/event-stream") && response.body && payload.message) {
      session = nextSession;
      mode = nextMode;
      updateRiskStatus(response.headers.get("x-rrt-risk-level"));
      displayedUserMessage = addMessageToChat("user", payload.message);
      streamedMessage = addMessageToChat("assistant", "");
      const reply = await readStream(response.body, streamedMessage.querySelector("p"), request);
      if (pending !== request) return;
      if (!reply.trim()) throw new Error("No reply was received. Please try again.");
      normalHistory = [...normalHistory, { role: "user", content: payload.message }, { role: "assistant", content: reply }].slice(-16);
      clearInput();
    } else {
      throw new Error("The server returned an unexpected reply. Please try again.");
    }
  } catch (error) {
    if (pending !== request) return;
    if (streamedMessage?.textContent.trim()) {
      clearInput();
      setError("The reply was interrupted. This exchange will stay out of the next model request.");
    } else {
      displayedUserMessage?.remove();
      streamedMessage?.remove();
      setError(error.message || "The connection was interrupted. Please try again.");
    }
  } finally {
    if (pending === request) {
      pending = undefined;
      updateControls();
      if (sessionEnded) endChat.focus();
      else if (mode === "awaiting-consent") supportChoices.querySelector("button").focus();
      else if (mode === "silent") quietPanel.querySelector("button").focus();
      else userInput.focus();
    }
  }
}

async function readStream(stream, textElement, request) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  try {
    while (pending === request) {
      const { done, value } = await reader.read();
      if (pending !== request) break;
      buffer += done ? decoder.decode() + "\n\n" : decoder.decode(value, { stream: true });
      const parsed = consumeSseEvents(buffer);
      buffer = parsed.buffer;
      text = appendEvents(parsed.events, text, textElement);
      if (done) break;
    }
  } finally {
    reader.releaseLock();
  }
  return text;
}

function updateControls() {
  const quiet = mode === "silent";
  hostedNotice.hidden = hostedConsent;
  chatMessages.hidden = !hostedConsent || quiet;
  chatActions.hidden = !hostedConsent;
  supportChoices.hidden = !hostedConsent || sessionEnded || mode !== "awaiting-consent";
  quietPanel.hidden = !hostedConsent || !quiet || sessionEnded;
  composer.hidden = !hostedConsent || sessionEnded || quiet || mode === "awaiting-consent";
  endSupport.hidden = sessionEnded || (mode !== "supportive" && mode !== "directive");
  disableSupport.hidden = sessionEnded || mode === "disabled" || quiet;
  userInput.disabled = Boolean(pending);
  sendButton.disabled = Boolean(pending);
  disableSupport.disabled = Boolean(pending);
  for (const button of choiceButtons) button.disabled = Boolean(pending);
}

function clearChat() {
  pending?.abort();
  pending = undefined;
  hostedConsent = false;
  session = undefined;
  sessionEnded = false;
  mode = "idle";
  normalHistory = [];
  chatMessages.replaceChildren();
  quietText.textContent = "";
  setError("");
  clearInput();
  updateRiskStatus();
  updateControls();
  startChat.focus();
}

function clearInput() {
  userInput.value = "";
  userInput.style.height = "auto";
}

function setError(text) {
  chatError.textContent = text;
  chatError.hidden = !text;
}

function addMessageToChat(role, content) {
  const messageEl = document.createElement("div");
  messageEl.className = "message " + role + "-message";
  const paragraph = document.createElement("p");
  paragraph.textContent = content;
  messageEl.appendChild(paragraph);
  chatMessages.appendChild(messageEl);
  chatMessages.scrollTop = chatMessages.scrollHeight;
  return messageEl;
}

function appendEvents(events, text, textElement) {
  for (const data of events) {
    if (data === "[DONE]") break;
    try {
      const payload = JSON.parse(data);
      const content = payload.response || payload.choices?.[0]?.delta?.content;
      if (typeof content === "string") {
        text += content;
        textElement.textContent = text;
        chatMessages.scrollTop = chatMessages.scrollHeight;
      }
    } catch { /* Ignore non-JSON stream events. */ }
  }
  return text;
}

function consumeSseEvents(buffer) {
  let normalized = buffer.replace(/\r/g, "");
  const events = [];
  let eventEndIndex;
  while ((eventEndIndex = normalized.indexOf("\n\n")) !== -1) {
    const record = normalized.slice(0, eventEndIndex);
    normalized = normalized.slice(eventEndIndex + 2);
    const dataLines = record.split("\n").filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart());
    if (dataLines.length > 0) events.push(dataLines.join("\n"));
  }
  return { events, buffer: normalized };
}

function updateRiskStatus(level) {
  if (level === "off") riskStatus.textContent = "Support prompts off";
  else riskStatus.textContent = level ? "Hosted keyword check: " + level : "No keyword check yet";
  riskStatus.classList.toggle("critical", level === "critical");
}
