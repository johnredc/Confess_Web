from flask_sqlalchemy import SQLAlchemy
from flask_login import UserMixin
from datetime import datetime

db = SQLAlchemy()

class User(db.Model, UserMixin):
    __tablename__ = "user"

    id = db.Column(db.Integer, primary_key=True)
    username = db.Column(db.String(80), unique=True, nullable=False)
    email = db.Column(db.String(120), unique=True, nullable=False)
    password_hash = db.Column(db.String(200), nullable=False)
    is_admin = db.Column(db.Boolean, default=False)
    avatar = db.Column(db.String(300), nullable=True)

    confessions = db.relationship("Confession", backref="author", lazy=True)
    comments = db.relationship("Comment", backref="author", lazy=True)


class Confession(db.Model):
    __tablename__ = "confession"

    id = db.Column(db.Integer, primary_key=True)
    title = db.Column(db.String(200), nullable=False)
    content = db.Column(db.Text, nullable=False)
    is_anonymous = db.Column(db.Boolean, default=False)
    image = db.Column(db.String(300), nullable=True)
    created_at = db.Column(db.DateTime, default=datetime.utcnow)

    author_id = db.Column(db.Integer, db.ForeignKey("user.id"), nullable=True)

    comments = db.relationship("Comment", backref="confession", lazy=True, cascade="all, delete-orphan")
    reactions = db.relationship("Reaction", backref="confession", lazy=True, cascade="all, delete-orphan")


class Comment(db.Model):
    __tablename__ = "comment"

    id = db.Column(db.Integer, primary_key=True)
    content = db.Column(db.Text, nullable=False)
    created_at = db.Column(db.DateTime, default=datetime.utcnow)

    confession_id = db.Column(db.Integer, db.ForeignKey("confession.id"), nullable=False)
    author_id = db.Column(db.Integer, db.ForeignKey("user.id"), nullable=True)

    reactions = db.relationship("CommentReaction", backref="comment", lazy=True, cascade="all, delete-orphan")


class Reaction(db.Model):
    __tablename__ = "reaction"

    id = db.Column(db.Integer, primary_key=True)
    confession_id = db.Column(db.Integer, db.ForeignKey("confession.id"), nullable=False)
    user_id = db.Column(db.Integer, db.ForeignKey("user.id"), nullable=False)
    reaction = db.Column(db.String(40), default="like")
    created_at = db.Column(db.DateTime, default=datetime.utcnow)

    __table_args__ = (
        db.UniqueConstraint("confession_id", "user_id", "reaction", name="u_conf_user_reaction"),
    )


class CommentReaction(db.Model):
    __tablename__ = "comment_reaction"

    id = db.Column(db.Integer, primary_key=True)
    comment_id = db.Column(db.Integer, db.ForeignKey("comment.id"), nullable=False)
    user_id = db.Column(db.Integer, db.ForeignKey("user.id"), nullable=False)
    reaction = db.Column(db.String(40), default="like")
    created_at = db.Column(db.DateTime, default=datetime.utcnow)

    __table_args__ = (
        db.UniqueConstraint("comment_id", "user_id", "reaction", name="u_comment_user_reaction"),
    )




class OTPSession(db.Model):
    __tablename__ = "otp_session"
    id = db.Column(db.Integer, primary_key=True)
    session_id = db.Column(db.String(64), unique=True, nullable=False)
    identifier = db.Column(db.String(200), nullable=False)  # email or phone
    code = db.Column(db.String(10), nullable=False)
    created_at = db.Column(db.DateTime, default=datetime.utcnow)
    expires_at = db.Column(db.DateTime, nullable=False)
    used = db.Column(db.Boolean, default=False)
