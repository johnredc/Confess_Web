import os
from flask import Flask, render_template, request, redirect, url_for, flash, jsonify
from flask_login import LoginManager, login_user, logout_user, login_required, current_user
from werkzeug.security import generate_password_hash, check_password_hash
from werkzeug.utils import secure_filename
from models import db, User, Confession, Comment, Reaction, CommentReaction, OTPSession
from datetime import datetime, timedelta
import uuid, random, smtplib
from email.message import EmailMessage
from dotenv import load_dotenv
import pymysql
from flask import send_from_directory

pymysql.install_as_MySQLdb()
load_dotenv()

app = Flask(__name__)
UPLOAD_FOLDER = "static/uploads"
os.makedirs(UPLOAD_FOLDER, exist_ok=True)

app.config["SQLALCHEMY_DATABASE_URI"] = os.getenv("DATABASE_URL", "mysql+pymysql://root:@localhost/confessiondb")
app.config["SQLALCHEMY_TRACK_MODIFICATIONS"] = False
app.config["SECRET_KEY"] = os.environ.get("SECRET_KEY", "dev-secret-key")
app.config["UPLOAD_FOLDER"] = UPLOAD_FOLDER
app.config["MAX_CONTENT_LENGTH"] = 2*1024*1024

db.init_app(app)
login_manager = LoginManager(app)
login_manager.login_view = "login"

@login_manager.user_loader
def load_user(uid):
    return User.query.get(int(uid))

with app.app_context():
    db.create_all()


# ----------------- OTP -----------------
def send_email_via_smtp(to_email, subject, body):
    smtp_host = os.getenv("SMTP_HOST", "smtp.gmail.com")
    smtp_port = int(os.getenv("SMTP_PORT", "587"))
    smtp_user = os.getenv("SMTP_USERNAME", "").strip().strip('"')
    smtp_pass = os.getenv("SMTP_PASSWORD", "").strip().strip('"')
    if not smtp_user or not smtp_pass:
        return False, "SMTP username/password missing"
    try:
        msg = EmailMessage()
        msg["Subject"] = subject
        msg["From"] = smtp_user
        msg["To"] = to_email
        msg.set_content(body)
        server = smtplib.SMTP(smtp_host, smtp_port, timeout=10)
        server.starttls()
        server.login(smtp_user, smtp_pass)
        server.send_message(msg)
        server.quit()
        return True, "sent"
    except Exception as e:
        print("SMTP ERROR:", e)
        return False, str(e)

def validate_otp_session_for_identifier(session_id, identifier):
    if not session_id:
        return False, "Missing otp_session"
    s = OTPSession.query.filter_by(session_id=session_id).first()
    if not s: return False, "Invalid OTP session"
    if s.used: return False, "OTP session already used"
    if s.identifier.strip().lower() != (identifier or "").strip().lower():
        return False, "OTP identifier mismatch"
    if datetime.utcnow() > s.expires_at:
        return False, "OTP session expired"
    return True, None


# ---------------- ROUTES ----------------
@app.route("/")
def index():
    confessions = Confession.query.order_by(Confession.created_at.desc()).all()
    return render_template("index.html", confessions=confessions)

@app.route("/uploads/<filename>")
def uploaded_file(filename):
    return send_from_directory(app.config["UPLOAD_FOLDER"], filename)



# ---------------- REGISTRATION ----------------
@app.route("/register", methods=["GET","POST"])
def register():
    if request.method == "GET":
        return render_template("register.html")

    otp_session = request.form.get("otp_session")
    otp_verified = request.form.get("otp_verified")
    email = request.form.get("email", "").strip()
    username = request.form.get("username", "").strip()
    password = request.form.get("password", "")

    if otp_verified != "1":
        # JS should handle OTP modal, so backend returns verification required
        return jsonify({"success": False, "message":"OTP verification required.","otp_session":otp_session or ""}), 200

    ok, reason = validate_otp_session_for_identifier(otp_session, email)
    if not ok:
        return jsonify({"success": False, "message": "OTP validation failed: "+reason}), 400

    if not username or not email or not password:
        return jsonify({"success": False, "message":"Missing fields"}), 400

    existing = User.query.filter((User.username==username)|(User.email==email)).first()
    if existing:
        return jsonify({"success": False, "message":"Username or email taken"}), 400

    avatar = request.files.get("avatar")
    avatar_filename = None
    if avatar and avatar.filename:
        avatar_filename = secure_filename(avatar.filename)
        avatar.save(os.path.join(app.config["UPLOAD_FOLDER"], avatar_filename))

    user = User(username=username, email=email, password_hash=generate_password_hash(password), avatar=avatar_filename)
    db.session.add(user)

    otp_s = OTPSession.query.filter_by(session_id=otp_session).first()
    if otp_s:
        otp_s.used = True

    db.session.commit()
    return jsonify({"success": True, "message":"Account created"}), 200


# ---------------- LOGIN ----------------
@app.route("/login", methods=["GET","POST"])
def login():
    if request.method == "GET":
        return render_template("login.html")

    username = request.form.get("username","").strip()
    password = request.form.get("password","")
    otp_session = request.form.get("otp_session")
    otp_verified = request.form.get("otp_verified")

    user = User.query.filter_by(username=username).first()
    if not user:
        return jsonify({"success": False, "message":"Invalid username"}), 400

    # Step 1 → User has not verified OTP yet
    if otp_verified != "1":
        return jsonify({
            "success": False,
            "message":"OTP verification required.",
            "otp_session": otp_session or ""
        }), 200

    # Step 2 → Validate OTP session
    ok, reason = validate_otp_session_for_identifier(otp_session, user.email)
    if not ok:
        return jsonify({"success": False, "message": "OTP validation failed: "+reason}), 400

    # Step 3 → Password check
    if not check_password_hash(user.password_hash, password):
        return jsonify({"success": False, "message":"Incorrect password"}), 400

    # Step 4 → Mark OTP session as used
    otp_s = OTPSession.query.filter_by(session_id=otp_session).first()
    if otp_s:
        otp_s.used = True
        db.session.commit()

    login_user(user)
    return jsonify({"success": True, "message":"Logged in","redirect_url":"/"}), 200


# ---------------- LOGOUT ----------------
@app.route("/logout")
@login_required
def logout():
    logout_user()
    return redirect(url_for("index"))


# ---------------- CONFESSIONS ----------------
@app.route("/create", methods=["GET", "POST"])
@login_required
def create_confession():
    if request.method == "POST":
        title = request.form["title"]
        content = request.form["content"]
        is_anonymous = "is_anonymous" in request.form
        image = None
        if "image" in request.files:
            file = request.files["image"]
            if file.filename:
                filename = secure_filename(file.filename)
                file.save(os.path.join(app.config["UPLOAD_FOLDER"], filename))
                image = filename
        confession = Confession(
            title=title,
            content=content,
            is_anonymous=is_anonymous,
            image=image,
            author_id=current_user.id
        )
        db.session.add(confession)
        db.session.commit()
        return redirect(url_for("index"))
    return render_template("create.html")


@app.route("/details/<int:id>")
def details(id):
    conf = Confession.query.get_or_404(id)
    comments = Comment.query.filter_by(confession_id=id).order_by(Comment.created_at.asc()).all()
    return render_template("details.html", confession=conf, comments=comments)


@app.route("/comment/<int:id>", methods=["POST"])
@login_required
def comment(id):
    content = request.form["content"]

    new_comment = Comment(
        content=content,
        confession_id=id,
        author_id=current_user.id
    )
    db.session.add(new_comment)
    db.session.commit()

    return redirect(url_for("details", id=id))


@app.route("/dashboard")
@login_required
def dashboard():
    confessions = Confession.query.filter_by(author_id=current_user.id).all()
    return render_template("dashboard.html", confessions=confessions)


@app.route("/edit/<int:id>", methods=["GET", "POST"])
@login_required
def edit_confession(id):
    conf = Confession.query.get_or_404(id)

    if conf.author_id != current_user.id and not current_user.is_admin:
        flash("Not allowed!", "danger")
        return redirect(url_for("index"))

    if request.method == "POST":
        conf.title = request.form["title"]
        conf.content = request.form["content"]
        conf.is_anonymous = "is_anonymous" in request.form

        db.session.commit()
        return redirect(url_for("details", id=id))

    return render_template("edit.html", confession=conf)


@app.route("/delete/<int:id>", methods=["POST"])
@login_required
def delete_confession(id):
    conf = Confession.query.get_or_404(id)

    if conf.author_id != current_user.id and not current_user.is_admin:
        flash("Not allowed", "danger")
        return redirect(url_for("dashboard"))

    db.session.delete(conf)
    db.session.commit()
    flash("Confession deleted.", "success")
    return redirect(url_for("dashboard"))


# ---------------- REACTIONS ----------------
@app.route("/react/confession/<int:id>", methods=["POST"])
@login_required
def react_confession(id):
    reaction_type = request.json.get("reaction")

    existing = Reaction.query.filter_by(
        confession_id=id,
        user_id=current_user.id,
        reaction=reaction_type
    ).first()

    if existing:
        db.session.delete(existing)
        db.session.commit()
        return jsonify({"status": "removed"})

    new_reaction = Reaction(
        confession_id=id,
        user_id=current_user.id,
        reaction=reaction_type
    )
    db.session.add(new_reaction)
    db.session.commit()

    return jsonify({"status": "added"})


@app.route("/react/comment/<int:id>", methods=["POST"])
@login_required
def react_comment(id):
    reaction_type = request.json.get("reaction")

    existing = CommentReaction.query.filter_by(
        comment_id=id,
        user_id=current_user.id,
        reaction=reaction_type
    ).first()

    if existing:
        db.session.delete(existing)
        db.session.commit()
        return jsonify({"status": "removed"})

    new_reaction = CommentReaction(
        comment_id=id,
        user_id=current_user.id,
        reaction=reaction_type
    )
    db.session.add(new_reaction)
    db.session.commit()

    return jsonify({"status": "added"})


# ---------------- EMAIL OTP ROUTES ----------------
@app.route("/send-otp", methods=["POST"])
def send_otp():
    data = request.get_json() or {}
    identifier = data.get("identifier")
    if not identifier:
        return jsonify({"success":False,"message":"Missing identifier"}),400

    if "@" not in identifier:
        user = User.query.filter_by(username=identifier).first()
        if not user:
            return jsonify({"success":False,"message":"User not found"}),400
        identifier = user.email

    session_id = uuid.uuid4().hex
    code = f"{random.randint(0,999999):06d}"
    expires = datetime.utcnow()+timedelta(minutes=10)
    s = OTPSession(session_id=session_id, identifier=identifier, code=code, expires_at=expires)
    db.session.add(s)
    db.session.commit()

    send_email_via_smtp(identifier, "Your verification code", f"Code: {code}\nExpires in 10 minutes.")
    return jsonify({"success":True,"session_id":session_id})


@app.route("/verify-otp", methods=["POST"])
def verify_otp():
    data = request.get_json() or {}
    session_id = data.get("session_id")
    otp = data.get("otp")
    purpose = data.get("purpose")  # <--- Add this

    if not session_id or not otp:
        return jsonify({"verified": False, "message": "Missing fields"}), 200

    s = OTPSession.query.filter_by(session_id=session_id).first()
    if not s:
        return jsonify({"verified": False, "message": "Invalid session"}), 200

    if s.used:
        return jsonify({"verified": False, "message": "Code already used"}), 200

    if datetime.utcnow() > s.expires_at:
        return jsonify({"verified": False, "message": "Code expired"}), 200

    if s.code != otp:
        return jsonify({"verified": False, "message": "Incorrect code"}), 200

    # -----------------------------
    #    🔥 PASSWORD RESET LOGIC
    # -----------------------------
    if purpose == "forgot_password":
        return jsonify({
            "verified": True,
            "next": "reset_password"
        }), 200

    # -----------------------------
    #    NORMAL LOGIN / REGISTER
    # -----------------------------
    return jsonify({"verified": True, "message": "OTP verified"}), 200


@app.route("/resend-otp", methods=["POST"])
def resend_otp():
    data = request.get_json() or {}
    session_id = data.get("session_id")
    if not session_id:
        return jsonify({"success":False,"message":"Missing session_id"}),400
    s = OTPSession.query.filter_by(session_id=session_id).first()
    if not s:
        return jsonify({"success":False,"message":"Invalid session"}),400
    s.code = f"{random.randint(0,999999):06d}"
    s.expires_at = datetime.utcnow() + timedelta(minutes=10)
    s.used = False
    db.session.commit()
    send_email_via_smtp(s.identifier, "New OTP code", f"Code: {s.code}\nExpires in 10 minutes.")
    return jsonify({"success":True,"message":"OTP resent"}),200


@app.route("/forgot-password/send-otp", methods=["POST"])
def forgot_password_send_otp():
    data = request.get_json() or {}
    email = data.get("email", "").strip().lower()

    if not email:
        return jsonify({"success": False, "message": "Email required"}), 400

    user = User.query.filter_by(email=email).first()
    if not user:
        return jsonify({"success": False, "message": "No account with that email"}), 400

    # Create OTP session
    session_id = uuid.uuid4().hex
    code = f"{random.randint(0,999999):06d}"
    expires = datetime.utcnow() + timedelta(minutes=10)

    s = OTPSession(
        session_id=session_id,
        identifier=email,
        code=code,
        expires_at=expires,
        used=False
    )
    db.session.add(s)
    db.session.commit()

    send_email_via_smtp(email, "Password Reset Code", f"Your reset code: {code}")

    return jsonify({"success": True, "session_id": session_id}), 200

@app.route("/forgot-password/reset", methods=["POST"])
def forgot_password_reset():
    data = request.get_json() or {}

    session_id = data.get("session_id")
    new_password = data.get("password")

    if not session_id or not new_password:
        return jsonify({"success": False, "message": "Missing fields"}), 400

    s = OTPSession.query.filter_by(session_id=session_id).first()
    if not s:
        return jsonify({"success": False, "message": "Invalid session"}), 400

    if s.used:
        return jsonify({"success": False, "message": "OTP already used"}), 400

    if datetime.utcnow() > s.expires_at:
        return jsonify({"success": False, "message": "OTP expired"}), 400

    # Fetch user
    user = User.query.filter_by(email=s.identifier).first()
    if not user:
        return jsonify({"success": False, "message": "User not found"}), 400

    # Update password
    user.password_hash = generate_password_hash(new_password)
    db.session.commit()

    # Mark OTP session as used
    s.used = True
    db.session.commit()

    return jsonify({"success": True, "message": "Password successfully reset"}), 200

# ---------------- RUN ----------------
if __name__ == "__main__":
    app.run(debug=True)
