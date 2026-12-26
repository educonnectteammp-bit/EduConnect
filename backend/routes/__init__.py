"""HTTP routes. Every feature blueprint is mounted under the versioned API prefix.

Each view must declare @public or @require_auth(...) (middleware/auth.py); views
without a declaration are refused.
"""

from __future__ import annotations

from flask import Blueprint, Flask

from config import Settings
from middleware.auth import enforce_declared_access
from routes import (
    academics,
    admin_accounts,
    admin_people,
    admin_system,
    admin_users,
    ai,
    announcements,
    attendance,
    auth,
    class_requests,
    college_admins,
    documents,
    exams,
    fees,
    forms,
    health,
    me,
    notifications,
    people,
    portal,
    reports,
    signup,
)

API_BLUEPRINT = "api_v1"


def register_blueprints(app: Flask, settings: Settings) -> None:
    api_v1 = Blueprint(API_BLUEPRINT, __name__, url_prefix=settings.api_prefix)
    api_v1.register_blueprint(health.bp)
    api_v1.register_blueprint(auth.bp)
    api_v1.register_blueprint(me.bp)
    api_v1.register_blueprint(class_requests.bp)
    api_v1.register_blueprint(admin_users.bp)
    api_v1.register_blueprint(admin_accounts.bp)
    api_v1.register_blueprint(college_admins.bp)
    api_v1.register_blueprint(people.bp)
    api_v1.register_blueprint(academics.bp)
    api_v1.register_blueprint(admin_people.bp)
    api_v1.register_blueprint(admin_system.bp)
    api_v1.register_blueprint(attendance.bp)
    api_v1.register_blueprint(attendance.teacher_bp)
    api_v1.register_blueprint(fees.admin_bp)
    api_v1.register_blueprint(fees.bp)
    api_v1.register_blueprint(exams.admin_bp)
    api_v1.register_blueprint(exams.bp)
    api_v1.register_blueprint(exams.results_bp)
    api_v1.register_blueprint(forms.bp)
    api_v1.register_blueprint(forms.portal_bp)
    api_v1.register_blueprint(documents.bp)
    api_v1.register_blueprint(announcements.bp)
    api_v1.register_blueprint(announcements.admin_bp)
    api_v1.register_blueprint(notifications.admin_bp)
    api_v1.register_blueprint(notifications.webhook_bp)
    api_v1.register_blueprint(portal.bp)
    api_v1.register_blueprint(signup.bp)
    api_v1.register_blueprint(ai.bp)
    api_v1.register_blueprint(portal.staff_bp)
    api_v1.register_blueprint(portal.admin_bp)
    api_v1.register_blueprint(reports.bp)
    api_v1.register_blueprint(reports.analytics_bp)
    app.register_blueprint(api_v1)
    enforce_declared_access(app, API_BLUEPRINT)
