from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, HTTPException, status
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import inspect, text
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import Base, engine, get_db
from app.routers import auth, conversations, uploads, users, ws

settings = get_settings()


@asynccontextmanager
async def lifespan(_: FastAPI):
    # Ensure schema tables exist on startup for seamless local/initial deployment
    Base.metadata.create_all(bind=engine)
    # Lightweight additive column sync for dev databases created before bio was added
    inspector = inspect(engine)
    if "users" in inspector.get_table_names():
        columns = {col["name"] for col in inspector.get_columns("users")}
        if "bio" not in columns:
            with engine.begin() as conn:
                conn.execute(text("ALTER TABLE users ADD COLUMN bio VARCHAR(300)"))
    if "messages" in inspector.get_table_names():
        msg_columns = {col["name"] for col in inspector.get_columns("messages")}
        if "delivered_at" not in msg_columns:
            col_type = "TIMESTAMPTZ" if engine.dialect.name == "postgresql" else "TIMESTAMP"
            with engine.begin() as conn:
                conn.execute(text(f"ALTER TABLE messages ADD COLUMN delivered_at {col_type}"))
    if "conversation_members" in inspector.get_table_names():
        member_columns = {col["name"] for col in inspector.get_columns("conversation_members")}
        if "role" not in member_columns:
            with engine.begin() as conn:
                conn.execute(
                    text("ALTER TABLE conversation_members ADD COLUMN role VARCHAR(20) NOT NULL DEFAULT 'member'")
                )
    # Clear stale online flags left behind by an abrupt server restart
    with engine.begin() as conn:
        conn.execute(text("UPDATE users SET is_online = FALSE WHERE is_online = TRUE"))
    yield


app = FastAPI(
    title=settings.APP_NAME,
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(users.router)
app.include_router(conversations.router)
app.include_router(uploads.router)
app.include_router(ws.router)


@app.get("/health", tags=["Health"])
def health_check(db: Session = Depends(get_db)) -> dict[str, str]:
    """Verify API and database connectivity for Render health checks."""
    try:
        db.execute(text("SELECT 1"))
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database connection failed.",
        ) from exc
    return {"status": "ok"}
