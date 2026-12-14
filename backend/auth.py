import os
from fastapi import Request, HTTPException
from dotenv import dotenv_values

server_sessions = {}

def is_admin_email(email: str) -> bool:
    """Checks if the given email is an administrator. Reads the file so an edit applies without a stale process value."""
    if not email:
        return False
    email_clean = email.strip().lower().strip('"').strip("'")
    env_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env")
    file_values = dotenv_values(env_path)
    admin_emails_str = file_values.get("ADMIN_EMAILS") or os.getenv("ADMIN_EMAILS") or ""
    admin_emails = [e.strip().lower().strip('"').strip("'") for e in admin_emails_str.split(",") if e.strip()]
    return email_clean in admin_emails

def _test_auth_allowed() -> bool:
    """Impersonation headers are only honored in an explicit test environment."""
    env = (os.getenv("ENV") or os.getenv("ENVIRONMENT") or "").strip().lower()
    if env in ("test", "testing"):
        return True
    flag = (os.getenv("ALLOW_TEST_AUTH") or "").strip().lower()
    return flag in ("1", "true", "yes")


def get_current_user(request: Request):
    """
    Validates the user by checking:
    1. Test headers ('X-Test-User' or 'X-User-Email') — only when ENV=test or ALLOW_TEST_AUTH=true
    2. Session in request.session or request.cookies against server_sessions
    3. Authorization header (Bearer token or session_id)
    """
    # 1. Check test headers for automated unit testing / mock invocations
    if _test_auth_allowed():
        test_user = request.headers.get("x-test-user") or request.headers.get("x-user-email")
        if test_user:
            username = test_user.strip().lower()
            is_admin = is_admin_email(username) or request.headers.get("x-test-admin") == "true"
            return {
                "user": {
                    "preferred_username": username,
                    "email": username,
                    "name": username.split("@")[0].capitalize(),
                    "role": "admin" if is_admin else "Standard"
                },
                "token": "test_mock_token",
                "username": username
            }

    # 2. Check session from session middleware or cookies
    session_id = None
    if hasattr(request, "session"):
        session_id = request.session.get("session_id")
    if not session_id:
        session_id = request.cookies.get("session_id")

    # 3. Check Authorization header
    if not session_id:
        auth_header = request.headers.get("Authorization") or request.headers.get("authorization")
        if auth_header and auth_header.startswith("Bearer "):
            bearer_token = auth_header[7:].strip()
            if bearer_token in server_sessions:
                session_id = bearer_token
            elif _test_auth_allowed() and "@" in bearer_token:
                username = bearer_token.strip().lower()
                is_admin = is_admin_email(username) or request.headers.get("x-test-admin") == "true"
                return {
                    "user": {
                        "preferred_username": username,
                        "email": username,
                        "name": username.split("@")[0].capitalize(),
                        "role": "admin" if is_admin else "Standard"
                    },
                    "token": "bearer_token",
                    "username": username
                }

    if not session_id or session_id not in server_sessions:
        raise HTTPException(
            status_code=401, 
            detail="Not authenticated"
        )
        
    session_data = server_sessions[session_id]
    user = session_data.get("user", {})
    token = session_data.get("token", "")
    username = (user.get("preferred_username") or user.get("email") or user.get("name") or "unknown").strip().lower()
        
    return {
        "user": user,
        "token": token,
        "username": username
    }

def get_current_admin(request: Request):
    """
    Ensures the current authenticated user has administrator privileges.
    """
    user_data = get_current_user(request)
    email = user_data["username"].lower()
    
    if (_test_auth_allowed() and request.headers.get("x-test-admin") == "true") or is_admin_email(email):
        return user_data

    raise HTTPException(
        status_code=403,
        detail="Forbidden: Admin access required"
    )
