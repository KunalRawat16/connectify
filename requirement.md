# Connectify – Real-Time Chat App Requirements

## 1. Project Overview
**Connectify** is a full-stack, real-time messaging web application enabling users to register, authenticate securely, discover other users, and exchange instant messages through persistent conversations. It is designed with a responsive modern UI, low-latency WebSocket communication, relational data persistence, and cloud deployment readiness.

---

## 2. Technology Stack

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| **Frontend** | React.js + Vite | Component-based single-page application (SPA) and fast bundling |
| **Styling** | Tailwind CSS | Utility-first, responsive, mobile-friendly UI design |
| **Backend** | FastAPI | High-performance REST APIs, business logic, and WebSocket server |
| **Real-Time** | WebSockets | Bidirectional instant messaging, presence, and live updates |
| **Database** | PostgreSQL | Relational persistence for users, conversations, and messages |
| **ORM** | SQLAlchemy | Database modeling, querying, and migrations (with Alembic) |
| **Authentication** | JWT + Google OAuth 2.0 | Stateless, secure authentication for REST/WebSockets + Google Sign-In |
| **Password Security** | bcrypt | Salted cryptographic hashing for user passwords |
| **Deployment** | Vercel + Render | Host frontend on Vercel; host FastAPI backend and PostgreSQL on Render |

---

## 3. Functional Requirements

### 3.1 Authentication & User Management
- **User Registration (Email & Password)**:
  - Users can sign up with a unique `username`, `email`, `display_name`, and `password`.
  - Validate email format, username uniqueness, and minimum password strength (e.g., ≥ 8 characters).
  - Passwords must be hashed using `bcrypt` before storage; plaintext passwords must never be stored or logged.
- **Standard Login**:
  - Users authenticate with `email` (or `username`) and `password`.
  - Backend verifies the password against the stored `bcrypt` hash and returns a signed JWT access token.
  - Return clear, non-leaky error messages (e.g., `"Invalid credentials"`) on failure; prevent local password login if the account was created exclusively via Google without a password set.
- **Google Account Login (OAuth 2.0 / Google Identity Services)**:
  - Login and registration pages include a **"Continue with Google"** button.
  - Frontend obtains a Google ID Token (`credential`) via Google Identity Services (`@react-oauth/google`) and sends it to the FastAPI backend.
  - Backend verifies the Google ID Token signature, audience (`GOOGLE_CLIENT_ID`), and `email_verified` claim using `google-auth`.
  - **First-Time Google Sign-In**: Automatically provisions a new user record using the Google profile (`email`, `name`, `picture`, `sub` as `google_id`) and generates a unique default `username` (which the user can customize later).
  - **Existing Account Handling**:
    - If a user with `google_id` exists, log them in and issue a Connectify JWT.
    - If an account with the same verified `email` already exists, link `google_id` to that account (updating `auth_provider` to support both) and issue a Connectify JWT.
- **Session Persistence & Logout**: Frontend securely manages JWT state and clears credentials upon logout or token expiration.
- **Profile Management**: Authenticated users can view and update their display name, username, avatar URL/initials, bio, and online status.

### 3.2 Contacts & Conversations
- **User Search**: Authenticated users can search for other registered users by username or display name to initiate chats.
- **Direct Messages (1-on-1)**: Users can start or resume a private conversation with another user without creating duplicate 1-on-1 rooms.
- **Group Chats (Optional / Phase 2)**: Users can create named group conversations, add/remove participants, and view member lists.
- **Conversation List**: Displays all active conversations sorted by most recent activity, showing the last message preview, timestamp, and unread count.

### 3.3 Real-Time Messaging (WebSockets)
- **Persistent WebSocket Connection**: Authenticated clients establish a WebSocket connection (authenticated via JWT) upon entering the app.
- **Instant Message Delivery**: Messages sent in a conversation are persisted to PostgreSQL and broadcast in real time to all connected participants of that conversation.
- **Message History & Pagination**: Opening a conversation loads recent message history via REST API with cursor/offset pagination for older messages.
- **Online/Offline Presence**: Real-time tracking of connected users (`online` / `offline` / `last_seen`).
- **Typing Indicators**: Optional real-time `typing` / `stop_typing` events scoped to the active conversation.
- **Read / Delivery Receipts**: Track when messages are delivered or read (`unread_count` resets when the user views the conversation).

### 3.4 UI & Responsiveness
- **Responsive Layout**:
  - **Desktop**: Split-pane view (left sidebar for conversations/search, right pane for active chat window).
  - **Mobile**: Single-pane navigation switching cleanly between conversation list and active chat view.
- **Real-Time Notifications**: Visual indicators (badges, toast/sound alerts) when new messages arrive in inactive conversations.
- **Connection Status Banner**: Clear feedback when WebSocket disconnects or reconnects automatically.

---

## 4. Non-Functional Requirements

### 4.1 Security
- Enforce `bcrypt` password hashing with strong work factors for local accounts.
- Verify Google ID Tokens server-side (`google-auth`) against `GOOGLE_CLIENT_ID` and require `email_verified == true`; never trust client-supplied Google user data without cryptographic verification.
- Validate all incoming payloads via Pydantic schemas in FastAPI.
- Protect all private REST endpoints and WebSocket connections with JWT verification.
- Enforce authorization checks so users can only read/send messages in conversations they belong to.
- Restrict CORS origins in FastAPI to the deployed Vercel frontend URL (and local dev URL during development).
- Use HTTPS (`https://`) and Secure WebSockets (`wss://`) in production.

### 4.2 Performance & Reliability
- Sub-second message delivery over active WebSockets.
- Automatic WebSocket reconnection with exponential backoff on the frontend.
- Database indexes on `users.email`, `users.username`, `messages.conversation_id`, and `messages.created_at` for fast query performance.
- Async FastAPI endpoints and proper database session lifecycle management.

### 4.3 Code Quality & Maintainability
- Modular backend architecture separating routers, models, schemas, services, and WebSocket connection managers.
- Clean React component hierarchy with custom hooks (`useAuth`, `useWebSocket`, `useChat`) and centralized API client.
- Environment-based configuration via `.env` files (never committing secrets).

---

## 5. High-Level Architecture

```text
+--------------------------+        HTTPS (REST)        +-----------------------------+
|   React + Vite + Tailwind| <------------------------> |   FastAPI Backend (Render)  |
|     Frontend (Vercel)    |                            |  - Auth (JWT + bcrypt)      |
|                          | <========================> |  - REST Endpoints           |
+--------------------------+     WSS (WebSockets)       |  - WS Connection Manager    |
                                                        +--------------+--------------+
                                                                       |
                                                                 SQLAlchemy ORM
                                                                       |
                                                                       v
                                                        +-----------------------------+
                                                        |   PostgreSQL DB (Render)    |
                                                        +-----------------------------+
```

---

## 6. Database Schema Design (PostgreSQL / SQLAlchemy)

### 6.1 `users`
- `id`: UUID / Integer (Primary Key)
- `username`: String (Unique, Indexed, Not Null)
- `email`: String (Unique, Indexed, Not Null)
- `display_name`: String (Not Null)
- `password_hash`: String (Nullable – required for `local` auth; `null` for Google-only accounts)
- `auth_provider`: Enum/String (`local`, `google`, `both`, Default `local`)
- `google_id`: String (Unique, Indexed, Nullable – Google `sub` identifier)
- `avatar_url`: String (Nullable)
- `is_online`: Boolean (Default `false`)
- `last_seen`: Timestamp with Timezone
- `created_at`: Timestamp with Timezone

### 6.2 `conversations`
- `id`: UUID / Integer (Primary Key)
- `name`: String (Nullable for 1-on-1, required for group chats)
- `is_group`: Boolean (Default `false`)
- `created_by`: Foreign Key -> `users.id`
- `created_at`: Timestamp with Timezone
- `updated_at`: Timestamp with Timezone

### 6.3 `conversation_members`
- `id`: UUID / Integer (Primary Key)
- `conversation_id`: Foreign Key -> `conversations.id` (Indexed)
- `user_id`: Foreign Key -> `users.id` (Indexed)
- `joined_at`: Timestamp with Timezone
- `last_read_at`: Timestamp with Timezone (Nullable)
- *Unique constraint*: `(conversation_id, user_id)`

### 6.4 `messages`
- `id`: UUID / Integer (Primary Key)
- `conversation_id`: Foreign Key -> `conversations.id` (Indexed)
- `sender_id`: Foreign Key -> `users.id` (Indexed)
- `content`: Text (Not Null)
- `message_type`: Enum/String (`text`, `system`, etc., Default `text`)
- `created_at`: Timestamp with Timezone (Indexed)
- `edited_at`: Timestamp with Timezone (Nullable)

---

## 7. API & WebSocket Specification

### 7.1 REST API Endpoints
- **Auth**
  - `POST /api/auth/register` – Create a new local user account (hashes password with `bcrypt`, returns user + JWT)
  - `POST /api/auth/login` – Verify local email/username + `bcrypt` password and return JWT token
  - `POST /api/auth/google` – Verify Google ID token, create or link user account, and return Connectify JWT token
  - `GET /api/auth/me` – Retrieve current authenticated user profile
- **Users**
  - `GET /api/users?search=<query>` – Search registered users
  - `PATCH /api/users/me` – Update current user profile
- **Conversations & Messages**
  - `GET /api/conversations` – List conversations for the current user
  - `POST /api/conversations` – Create or retrieve a 1-on-1 (or group) conversation
  - `GET /api/conversations/{conversation_id}/messages?limit=50&before=<cursor>` – Fetch paginated message history
  - `POST /api/conversations/{conversation_id}/read` – Mark messages in a conversation as read
- **Health Check**
  - `GET /health` – Service & database health check for Render

### 7.2 WebSocket Endpoint & Events
- **Endpoint**: `WS /ws?token=<JWT>` (or subprotocol/first-message auth)
- **Client -> Server Events**:
  - `send_message`: `{ "type": "send_message", "conversation_id": "...", "content": "..." }`
  - `typing`: `{ "type": "typing", "conversation_id": "...", "is_typing": true }`
  - `mark_read`: `{ "type": "mark_read", "conversation_id": "..." }`
- **Server -> Client Events**:
  - `new_message`: Broadcast persisted message payload to conversation participants
  - `user_presence`: `{ "type": "user_presence", "user_id": "...", "is_online": true, "last_seen": "..." }`
  - `typing`: `{ "type": "typing", "conversation_id": "...", "user_id": "...", "is_typing": true }`
  - `read_receipt`: `{ "type": "read_receipt", "conversation_id": "...", "user_id": "...", "last_read_at": "..." }`
  - `error`: Structured error feedback for invalid actions

---

## 8. Proposed Repository Structure

```text
connectify/
├── backend/
│   ├── app/
│   │   ├── main.py              # FastAPI app, CORS, router registration
│   │   ├── config.py            # Environment settings
│   │   ├── database.py          # SQLAlchemy engine & session dependency
│   │   ├── models/              # SQLAlchemy ORM models
│   │   ├── schemas/             # Pydantic request/response schemas
│   │   ├── routers/             # auth, users, conversations, ws
│   │   ├── services/            # auth/security (JWT, bcrypt), chat logic
│   │   └── websocket/           # ConnectionManager for active sockets
│   ├── alembic/                 # Database migrations
│   ├── requirements.txt
│   └── .env.example
├── frontend/
│   ├── src/
│   │   ├── api/                 # Axios/Fetch wrappers with JWT interceptor
│   │   ├── components/          # Auth forms, Sidebar, ChatWindow, MessageBubble
│   │   ├── context/             # AuthContext, WebSocketContext
│   │   ├── hooks/               # Custom hooks
│   │   ├── pages/               # Login, Register, ChatDashboard
│   │   ├── App.jsx
│   │   └── main.jsx
│   ├── package.json
│   ├── tailwind.config.js
│   └── .env.example
└── requirement.md
```

---

## 9. Deployment & Environment Configuration

### 9.1 Backend & Database (Render)
- Provision a **Render PostgreSQL** instance.
- Deploy **FastAPI** as a Render Web Service:
  - Build Command: `pip install -r requirements.txt`
  - Start Command: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
  - Health Check Path: `/health`
- Required Backend Environment Variables:
  - `DATABASE_URL` (PostgreSQL connection string from Render)
  - `JWT_SECRET_KEY` (Strong random secret)
  - `JWT_ALGORITHM` (`HS256`)
  - `ACCESS_TOKEN_EXPIRE_MINUTES` (e.g., `60` or `1440`)
  - `GOOGLE_CLIENT_ID` (Google OAuth 2.0 Web Client ID for verifying ID tokens)
  - `ALLOWED_ORIGINS` (Vercel production domain + `http://localhost:5173`)

### 9.2 Frontend (Vercel)
- Connect the `frontend/` directory to **Vercel** (Vite preset).
- Configure SPA routing rewrite (`vercel.json`) so client-side routes resolve cleanly on refresh.
- Required Frontend Environment Variables:
  - `VITE_API_BASE_URL` (e.g., `https://connectify-api.onrender.com`)
  - `VITE_WS_BASE_URL` (e.g., `wss://connectify-api.onrender.com`)
  - `VITE_GOOGLE_CLIENT_ID` (Google OAuth 2.0 Web Client ID for Google Sign-In button)

---

## 10. Implementation Milestones & Acceptance Criteria

1. **Phase 1 – Project Setup & Database**: Initialize `frontend/` (React + Vite + Tailwind) and `backend/` (FastAPI + SQLAlchemy + Alembic + PostgreSQL connection).
2. **Phase 2 – Auth & User System**: Implement `bcrypt` hashing, JWT issuance/validation, `/register`, `/login`, `/google` (Google ID token verification), `/me`, and frontend Register/Login UI with a "Continue with Google" option.
3. **Phase 3 – Core Chat & REST APIs**: Build conversation creation, user search, message persistence, and paginated message history.
4. **Phase 4 – Real-Time WebSockets**: Implement FastAPI WebSocket `ConnectionManager`, instant messaging, online presence, typing indicators, and unread counts.
5. **Phase 5 – UI Polish & Deployment**: Responsive design refinement, error/reconnection handling, deploy PostgreSQL + FastAPI to Render, deploy React + Vite to Vercel, and verify end-to-end production flow (`HTTPS` + `WSS`).
