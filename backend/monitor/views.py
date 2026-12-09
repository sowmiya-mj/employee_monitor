from datetime import timedelta
from decimal import Decimal, InvalidOperation
from django.conf import settings
from django.contrib.auth import authenticate
from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.validators import validate_email
from django.db import IntegrityError
from django.db.models import Q, Sum
from django.utils import timezone
from django.utils.dateparse import parse_date
from rest_framework import serializers, status
from rest_framework.authtoken.models import Token
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response

from .geo import distance_meters
from .models import (
    Attendance,
    Client,
    ClientVisit,
    ManagerTask,
    ManagerVisit,
    SalarySetting,
    Task,
    User,
)
from .serializers import (
    AttendanceSerializer,
    ClientSerializer,
    ClientVisitSerializer,
    ManagerTaskSerializer,
    ManagerVisitSerializer,
    TaskSerializer,
    UserSerializer,
)


# ---------- Helpers ----------


def visible_employee_ids(user):
    """Which employees' records this user may see.
    Admin: everyone. Team lead: own team. Employee: only self."""
    if user.role == User.ADMIN:
        return User.objects.filter(
            role__in=[User.EMPLOYEE, User.TL, User.MANAGER]
        ).values_list("id", flat=True)
    if user.role == User.TL:
        # own team + the team lead's own records
        return User.objects.filter(Q(tl=user) | Q(id=user.id)).values_list(
            "id", flat=True
        )
    return [user.id]


# GPS readings with accuracy worse than this are rejected
MAX_ACCURACY_METERS = 2000


def get_position(request):
    """Read latitude and longitude from the request. Returns (lat, lng) or None.
    Raises a 400 error when the GPS accuracy is missing or too weak."""
    try:
        position = float(request.data["latitude"]), float(request.data["longitude"])
    except (KeyError, TypeError, ValueError):
        return None

    try:
        accuracy = float(request.data["accuracy"])
    except (KeyError, TypeError, ValueError):
        raise serializers.ValidationError({"detail": "Location accuracy is required"})

    if accuracy > MAX_ACCURACY_METERS:
        raise serializers.ValidationError(
            {
                "detail": f"GPS signal is weak (accuracy {round(accuracy)} m). "
                "Move to an open area and try again."
            }
        )
    return position


def employee_only(user):
    """A Response if the user is not an employee, else None."""
    if user.role != User.EMPLOYEE:
        return Response(
            {"detail": "Only employees can do this"}, status=status.HTTP_403_FORBIDDEN
        )
    return None


def attendance_user_only(user):
    """A Response if the user cannot mark attendance (admin), else None.
    Employees and team leads can check in and out."""
    if user.role not in (User.EMPLOYEE, User.TL, User.MANAGER):
        return Response(
            {"detail": "Only employees, team leads and managers can do this"},
            status=status.HTTP_403_FORBIDDEN,
        )
    return None


def check_radius(position, latitude, longitude, radius, place):
    """Returns (distance, None) when inside the radius, else (distance, error Response)."""
    distance = distance_meters(position[0], position[1], latitude, longitude)
    if distance > radius:
        return distance, Response(
            {
                "detail": f"You are {distance} m from {place}. Move within {radius} m and try again.",
                "distanceMeters": distance,
            },
            status=status.HTTP_400_BAD_REQUEST,
        )
    return distance, None


@api_view(["POST"])
@permission_classes([AllowAny])
def login(request):
    """Log in with email and password. Returns a token and the user."""
    email = (request.data.get("email") or "").strip().lower()
    password = request.data.get("password") or ""
    role = (request.data.get("role") or "").strip().lower()

    if not email or not password:
        return Response(
            {"detail": "Enter your email and password"},
            status=status.HTTP_400_BAD_REQUEST,
        )

    # The email is also the username
    user = authenticate(request, username=email, password=password)
    if user is None:
        # Correct password on a deactivated account: tell them clearly
        inactive = User.objects.filter(username=email, is_active=False).first()
        if inactive is not None and inactive.check_password(password):
            return Response(
                {"detail": "This account is deactivated. Contact your admin."},
                status=status.HTTP_403_FORBIDDEN,
            )
        return Response(
            {"detail": "Wrong email or password"},
            status=status.HTTP_401_UNAUTHORIZED,
        )

      # The role chosen on the login page must match the account's role
    if role and user.role != role:
        labels = {
            "admin": "an admin",
            "manager": "a manager",
            "tl": "a team lead",
            "employee": "an employee",
        }        
        return Response(
            {"detail": f"This account is not {labels.get(role, role)} account. Choose the correct role."},
            status=status.HTTP_403_FORBIDDEN,
        )

    token, _ = Token.objects.get_or_create(user=user)
    return Response({"token": token.key, "user": UserSerializer(user).data})


@api_view(["POST"])
def logout(request):
    """Delete the token of the logged-in user."""
    Token.objects.filter(user=request.user).delete()
    return Response(status=status.HTTP_204_NO_CONTENT)


@api_view(["GET"])
def me(request):
    """The logged-in user (used to restore the session after a page refresh)."""
    return Response(UserSerializer(request.user).data)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def user_list(request):
    """All users, so the screens can show names. No passwords are returned."""
    users = User.objects.all().order_by("id")
    return Response(UserSerializer(users, many=True).data)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def create_user(request):
    """Admin only: add a new team lead or employee."""
    if request.user.role != User.ADMIN:
        return Response(
            {"detail": "Only admin can add users"},
            status=status.HTTP_403_FORBIDDEN,
        )

    name = (request.data.get("name") or "").strip()
    email = (request.data.get("email") or "").strip().lower()
    password = request.data.get("password") or ""
    role = (request.data.get("role") or "").strip().lower()
    tl_id = request.data.get("tlId")
    manager_id = request.data.get("managerId")
    salary = request.data.get("monthlySalary") or 0

    if not name or not email or not password:
        return Response(
            {"detail": "Name, email and password are required"},
            status=status.HTTP_400_BAD_REQUEST,
        )

    if role not in (User.MANAGER, User.TL, User.EMPLOYEE):
        return Response(
            {"detail": "Role must be Manager, Team lead or Employee"},
            status=status.HTTP_400_BAD_REQUEST,
        )

    try:
        validate_email(email)
    except DjangoValidationError:
        return Response(
            {"detail": "Enter a valid email address"},
            status=status.HTTP_400_BAD_REQUEST,
        )

    if len(password) < 6:
        return Response(
            {"detail": "Password must be at least 6 characters"},
            status=status.HTTP_400_BAD_REQUEST,
        )

    # The email is also the username
    if User.objects.filter(username=email).exists():
        return Response(
            {"detail": "A user with this email already exists"},
            status=status.HTTP_400_BAD_REQUEST,
        )

    try:
        salary = Decimal(str(salary))
        if salary < 0:
            raise InvalidOperation
    except InvalidOperation:
        return Response(
            {"detail": "Enter a valid monthly salary"},
            status=status.HTTP_400_BAD_REQUEST,
        )

    # An employee must belong to an active team lead
    tl = None
    if role == User.EMPLOYEE:
        if not tl_id:
            return Response(
                {"detail": "Choose a team lead for this employee"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        tl = User.objects.filter(id=tl_id, role=User.TL, is_active=True).first()
        if tl is None:
            return Response(
                {"detail": "Selected team lead was not found"},
                status=status.HTTP_400_BAD_REQUEST,
            )

    # A team lead can report to a manager (optional for now)
    manager = None
    if role == User.TL and manager_id:
        manager = User.objects.filter(
            id=manager_id, role=User.MANAGER, is_active=True
        ).first()
        if manager is None:
            return Response(
                {"detail": "Selected manager was not found"},
                status=status.HTTP_400_BAD_REQUEST,
            )

    user = User.objects.create_user(
        username=email,
        email=email,
        password=password,
        first_name=name,
        role=role,
        tl=tl,
        manager=manager,
        monthly_salary=salary,
    )
    return Response(UserSerializer(user).data, status=status.HTTP_201_CREATED)


@api_view(["PATCH", "DELETE"])
@permission_classes([IsAuthenticated])
def update_user(request, user_id):
    """Admin only: change an employee's team lead, or deactivate / reactivate a user."""
    if request.user.role != User.ADMIN:
        return Response(
            {"detail": "Only admin can change users"},
            status=status.HTTP_403_FORBIDDEN,
        )

    target = User.objects.filter(id=user_id).first()
    if target is None:
        return Response(
            {"detail": "User not found"},
            status=status.HTTP_404_NOT_FOUND,
        )

    # Permanent delete: only a deactivated user, never yourself or an admin
    if request.method == "DELETE":
        if target.id == request.user.id:
            return Response(
                {"detail": "You cannot delete your own account"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if target.role == User.ADMIN:
            return Response(
                {"detail": "An admin account cannot be deleted here"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if target.is_active:
            return Response(
                {"detail": "Deactivate this user first, then delete"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        target.delete()
        return Response({"detail": "User deleted"})

    # Move an employee to another team lead
    if "tlId" in request.data:
        if target.role != User.EMPLOYEE:
            return Response(
                {"detail": "Only employees have a team lead"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            new_tl_id = int(request.data.get("tlId"))
        except (TypeError, ValueError):
            return Response(
                {"detail": "Choose a team lead"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        new_tl = User.objects.filter(id=new_tl_id, role=User.TL, is_active=True).first()
        if new_tl is None:
            return Response(
                {"detail": "Selected team lead was not found"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        target.tl = new_tl

    # Move a team lead to another manager
    if "managerId" in request.data:
        if target.role != User.TL:
            return Response(
                {"detail": "Only team leads have a manager"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            new_manager_id = int(request.data.get("managerId"))
        except (TypeError, ValueError):
            return Response(
                {"detail": "Choose a manager"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        new_manager = User.objects.filter(
            id=new_manager_id, role=User.MANAGER, is_active=True
        ).first()
        if new_manager is None:
            return Response(
                {"detail": "Selected manager was not found"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        target.manager = new_manager

    # Deactivate or reactivate (the user is kept, so old records stay safe)
    if "isActive" in request.data:
        is_active = request.data.get("isActive")
        if not isinstance(is_active, bool):
            return Response(
                {"detail": "isActive must be true or false"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if not is_active:
            if target.id == request.user.id:
                return Response(
                    {"detail": "You cannot deactivate your own account"},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if target.role == User.TL and target.team_members.filter(is_active=True).exists():
                return Response(
                    {"detail": "Move this team lead's employees to another team lead first"},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if target.role == User.MANAGER and target.team_leads.filter(is_active=True).exists():
                return Response(
                    {"detail": "Move this manager's team leads to another manager first"},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            # Log the user out everywhere
            Token.objects.filter(user=target).delete()
            # Scheduled client visits of this person will never happen
            ClientVisit.objects.filter(
                employee=target, status=ClientVisit.SCHEDULED
            ).delete()
        else:
            if target.role == User.EMPLOYEE and target.tl and not target.tl.is_active:
                return Response(
                    {"detail": "This employee's team lead is deactivated. Reactivate the team lead first"},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if target.role == User.TL and target.manager and not target.manager.is_active:
                return Response(
                    {"detail": "This team lead's manager is deactivated. Reactivate the manager first"},
                    status=status.HTTP_400_BAD_REQUEST,
                )
        target.is_active = is_active

    target.save()
    return Response(UserSerializer(target).data)


# ---------- Clients ----------


@api_view(["GET"])
def client_list(request):
    return Response(ClientSerializer(Client.objects.all().order_by("id"), many=True).data)


@api_view(["GET"])
def office(request):
    """Office location and radius, used by the React app."""
    o = settings.OFFICE
    return Response(
        {
            "name": o["name"],
            "latitude": o["latitude"],
            "longitude": o["longitude"],
            "radiusMeters": o["radius_meters"],
        }
    )


# ---------- Attendance ----------


@api_view(["GET"])
def attendance_list(request):
    """Attendance records the user may see. Optional filters: ?date=YYYY-MM-DD, ?month=YYYY-MM"""
    auto_close_past_days()
    records = Attendance.objects.filter(employee_id__in=visible_employee_ids(request.user))

    date = request.query_params.get("date")
    month = request.query_params.get("month")
    if date:
        records = records.filter(date=date)
    if month:
        records = records.filter(date__startswith=month)
    if not date and not month:
        # No filter given: only the last 31 days, so the list stays small
        since = timezone.localdate() - timedelta(days=31)
        records = records.filter(date__gte=since)

    return Response(AttendanceSerializer(records, many=True).data)


def to_minutes(value):
    """'10:05' string or a time object -> minutes since midnight."""
    if isinstance(value, str):
        hour, minute = value.split(":")
        return int(hour) * 60 + int(minute)
    return value.hour * 60 + value.minute


def minutes_late(check_in):
    """Minutes after WORK_HOURS start + grace (10:20 -> 15 when grace is 5)."""
    hours = settings.WORK_HOURS
    limit = to_minutes(hours["start"]) + hours["grace_minutes"]
    return max(0, to_minutes(check_in) - limit)


def minutes_early(check_out):
    """Minutes before WORK_HOURS end."""
    return max(0, to_minutes(settings.WORK_HOURS["end"]) - to_minutes(check_out))


@api_view(["POST"])
def attendance_check_in(request):
    denied = attendance_user_only(request.user)
    if denied:
        return denied

    position = get_position(request)
    if position is None:
        return Response(
            {"detail": "Location is required"}, status=status.HTTP_400_BAD_REQUEST
        )

    today = timezone.localdate()
    if Attendance.objects.filter(employee=request.user, date=today).exists():
        return Response(
            {"detail": "You have already checked in today"},
            status=status.HTTP_400_BAD_REQUEST,
        )

    o = settings.OFFICE
    distance, error = check_radius(
        position, o["latitude"], o["longitude"], o["radius_meters"], o["name"]
    )
    if error:
        return error
    now_time = timezone.localtime().time().replace(microsecond=0)
    late = minutes_late(now_time)
    # The reason is saved only when the check-in is late
    late_reason = (request.data.get("lateReason") or "").strip()[:200] if late else ""
    try:
        record = Attendance.objects.create(
            employee=request.user,
            date=today,
            check_in=now_time,
            late_minutes=late,
            late_reason=late_reason,
            status=Attendance.INCOMPLETE,  # becomes present after check-out
            distance_meters=distance,
        )
    except IntegrityError:
        # two quick clicks: the other request already created today's record
        return Response(
            {"detail": "You have already checked in today"},
            status=status.HTTP_400_BAD_REQUEST,
        )
    return Response(AttendanceSerializer(record).data, status=status.HTTP_201_CREATED)


@api_view(["POST"])
def attendance_check_out(request):
    denied = attendance_user_only(request.user)
    if denied:
        return denied

    position = get_position(request)
    if position is None:
        return Response(
            {"detail": "Location is required"}, status=status.HTTP_400_BAD_REQUEST
        )

    record = Attendance.objects.filter(
        employee=request.user, date=timezone.localdate()
    ).first()
    if record is None or record.check_in is None:
        return Response(
            {"detail": "Check in first"}, status=status.HTTP_400_BAD_REQUEST
        )
    if record.check_out is not None:
        return Response(
            {"detail": "You have already checked out today"},
            status=status.HTTP_400_BAD_REQUEST,
        )

    o = settings.OFFICE
    distance, error = check_radius(
        position, o["latitude"], o["longitude"], o["radius_meters"], o["name"]
    )
    if error:
        return error

    record.check_out = timezone.localtime().time().replace(microsecond=0)
    record.early_out_minutes = minutes_early(record.check_out)
    record.status = Attendance.PRESENT
    record.save()
    return Response(AttendanceSerializer(record).data)


# ---------- Client visits ----------


@api_view(["GET", "POST"])
def visit_list(request):
    user = request.user

    if request.method == "GET":
        visits = ClientVisit.objects.filter(employee_id__in=visible_employee_ids(user))
        return Response(ClientVisitSerializer(visits, many=True).data)

    # POST: a team lead assigns a visit to someone in their team
    if user.role != User.TL:
        return Response(
            {"detail": "Only team leads can assign visits"},
            status=status.HTTP_403_FORBIDDEN,
        )

    employee_id = request.data.get("employeeId")
    client_id = request.data.get("clientId")
    date = request.data.get("date")
    if not (employee_id and client_id and date):
        return Response(
            {"detail": "Choose an employee, a client and a visit date"},
            status=status.HTTP_400_BAD_REQUEST,
        )

    employee = User.objects.filter(id=employee_id, tl=user).first()
    if employee is None:
        return Response(
            {"detail": "This employee is not in your team"},
            status=status.HTTP_400_BAD_REQUEST,
        )
    client = Client.objects.filter(id=client_id).first()
    if client is None:
        return Response(
            {"detail": "Client not found"}, status=status.HTTP_400_BAD_REQUEST
        )

    try:
        visit = ClientVisit.objects.create(employee=employee, client=client, date=date)
    except Exception:
        return Response(
            {"detail": "Enter a valid date (YYYY-MM-DD)"},
            status=status.HTTP_400_BAD_REQUEST,
        )
    visit.refresh_from_db()
    return Response(ClientVisitSerializer(visit).data, status=status.HTTP_201_CREATED)


@api_view(["POST"])
def visit_check_in(request, visit_id):
    denied = employee_only(request.user)
    if denied:
        return denied

    visit = ClientVisit.objects.filter(id=visit_id, employee=request.user).first()
    if visit is None:
        return Response({"detail": "Visit not found"}, status=status.HTTP_404_NOT_FOUND)
    if visit.status != ClientVisit.SCHEDULED:
        return Response(
            {"detail": "This visit is not scheduled"},
            status=status.HTTP_400_BAD_REQUEST,
        )
    if visit.date != timezone.localdate():
        return Response(
            {"detail": f"This visit is scheduled for {visit.date}, not today"},
            status=status.HTTP_400_BAD_REQUEST,
        )

    position = get_position(request)
    if position is None:
        return Response(
            {"detail": "Location is required"}, status=status.HTTP_400_BAD_REQUEST
        )

    client = visit.client
    distance, error = check_radius(
        position, client.latitude, client.longitude, client.radius_meters, client.name
    )
    if error:
        return error

    visit.status = ClientVisit.COMPLETED
    visit.check_in_time = timezone.localtime().time().replace(microsecond=0)
    visit.distance_meters = distance
    visit.save()
    return Response(ClientVisitSerializer(visit).data)


# ---------- Manager visits (manager -> team lead -> employees) ----------


@api_view(["GET", "POST"])
def manager_visit_list(request):
    user = request.user

    if request.method == "GET":
        if user.role == User.ADMIN:
            visits = ManagerVisit.objects.all()
        elif user.role == User.MANAGER:
            visits = ManagerVisit.objects.filter(manager=user)
        elif user.role == User.TL:
            visits = ManagerVisit.objects.filter(tl=user)
        else:
            visits = ManagerVisit.objects.none()
        return Response(ManagerVisitSerializer(visits, many=True).data)

    # POST: a manager gives a client meeting to one of their team leads
    if user.role != User.MANAGER:
        return Response(
            {"detail": "Only managers can assign client meetings"},
            status=status.HTTP_403_FORBIDDEN,
        )

    tl_id = request.data.get("tlId")
    client_id = request.data.get("clientId")
    raw_date = request.data.get("date")
    note = (request.data.get("note") or "").strip()[:300]
    if not (tl_id and client_id and raw_date):
        return Response(
            {"detail": "Choose a team lead, a client and a meeting date"},
            status=status.HTTP_400_BAD_REQUEST,
        )

    try:
        meeting_date = parse_date(str(raw_date))
    except ValueError:
        meeting_date = None
    if meeting_date is None:
        return Response(
            {"detail": "Enter a valid date (YYYY-MM-DD)"},
            status=status.HTTP_400_BAD_REQUEST,
        )
    if meeting_date < timezone.localdate():
        return Response(
            {"detail": "The meeting date cannot be in the past"},
            status=status.HTTP_400_BAD_REQUEST,
        )

    tl = User.objects.filter(
        id=tl_id, role=User.TL, manager=user, is_active=True
    ).first()
    if tl is None:
        return Response(
            {"detail": "This team lead is not under you"},
            status=status.HTTP_400_BAD_REQUEST,
        )
    client = Client.objects.filter(id=client_id).first()
    if client is None:
        return Response(
            {"detail": "Client not found"}, status=status.HTTP_400_BAD_REQUEST
        )

    meeting = ManagerVisit.objects.create(
        manager=user, tl=tl, client=client, date=meeting_date, note=note
    )
    return Response(
        ManagerVisitSerializer(meeting).data, status=status.HTTP_201_CREATED
    )


@api_view(["POST"])
def manager_visit_assign(request, visit_id):
    """A team lead gives the manager's meeting to employees of their team."""
    user = request.user
    if user.role != User.TL:
        return Response(
            {"detail": "Only team leads can assign this meeting to employees"},
            status=status.HTTP_403_FORBIDDEN,
        )

    meeting = ManagerVisit.objects.filter(id=visit_id, tl=user).first()
    if meeting is None:
        return Response(
            {"detail": "Meeting not found"}, status=status.HTTP_404_NOT_FOUND
        )
    if meeting.date < timezone.localdate():
        return Response(
            {"detail": "The date of this meeting has passed"},
            status=status.HTTP_400_BAD_REQUEST,
        )

    raw_ids = request.data.get("employeeIds")
    if not isinstance(raw_ids, list) or not raw_ids:
        return Response(
            {"detail": "Choose at least one employee"},
            status=status.HTTP_400_BAD_REQUEST,
        )
    try:
        ids = {int(i) for i in raw_ids}
    except (TypeError, ValueError):
        return Response(
            {"detail": "Choose valid employees"},
            status=status.HTTP_400_BAD_REQUEST,
        )

    employees = User.objects.filter(
        id__in=ids, tl=user, role=User.EMPLOYEE, is_active=True
    )
    if employees.count() != len(ids):
        return Response(
            {"detail": "Some of these employees are not in your team"},
            status=status.HTTP_400_BAD_REQUEST,
        )

    already = set(meeting.assigned_visits.values_list("employee_id", flat=True))
    created = 0
    for employee in employees:
        if employee.id in already:
            continue
        ClientVisit.objects.create(
            employee=employee,
            client=meeting.client,
            date=meeting.date,
            parent=meeting,
        )
        created += 1

    if created == 0:
        return Response(
            {"detail": "These employees already have this meeting"},
            status=status.HTTP_400_BAD_REQUEST,
        )
    return Response(ManagerVisitSerializer(meeting).data)


# ---------- Tasks ----------

MAX_PROOF_BYTES = 2 * 1024 * 1024  # 2 MB (the React app already limits to 1 MB)


def task_response(task, request, http_status=status.HTTP_200_OK):
    return Response(
        TaskSerializer(task, context={"request": request}).data, status=http_status
    )


@api_view(["GET", "POST"])
def task_list(request):
    user = request.user

    if request.method == "GET":
        tasks = Task.objects.filter(assigned_to_id__in=visible_employee_ids(user))
        return Response(
            TaskSerializer(tasks, many=True, context={"request": request}).data
        )

    # POST: a team lead assigns a task to someone in their team
    if user.role != User.TL:
        return Response(
            {"detail": "Only team leads can assign tasks"},
            status=status.HTTP_403_FORBIDDEN,
        )

    title = (request.data.get("title") or "").strip()
    description = (request.data.get("description") or "").strip()
    employee_id = request.data.get("employeeId")
    due_date = request.data.get("dueDate")
    if not (title and employee_id and due_date):
        return Response(
            {"detail": "Title, employee and due date are required"},
            status=status.HTTP_400_BAD_REQUEST,
        )

    employee = User.objects.filter(id=employee_id, tl=user).first()
    if employee is None:
        return Response(
            {"detail": "This employee is not in your team"},
            status=status.HTTP_400_BAD_REQUEST,
        )

    # Optional: link this task to a manager's weekly / monthly task
    parent = None
    parent_id = request.data.get("parentId")
    if parent_id:
        parent = ManagerTask.objects.filter(id=parent_id, tl=user).first()
        if parent is None:
            return Response(
                {"detail": "Manager task not found"},
                status=status.HTTP_400_BAD_REQUEST,
            )

    try:
        task = Task.objects.create(
            title=title,
            description=description,
            assigned_to=employee,
            assigned_by=user,
            due_date=due_date,
            parent=parent,
        )
    except Exception:
        return Response(
            {"detail": "Enter a valid due date (YYYY-MM-DD)"},
            status=status.HTTP_400_BAD_REQUEST,
        )
    task.refresh_from_db()
    return task_response(task, request, status.HTTP_201_CREATED)


@api_view(["POST"])
def task_submit(request, task_id):
    """Employee uploads the proof screenshot (multipart field name: proof)."""
    denied = employee_only(request.user)
    if denied:
        return denied

    task = Task.objects.filter(id=task_id, assigned_to=request.user).first()
    if task is None:
        return Response({"detail": "Task not found"}, status=status.HTTP_404_NOT_FOUND)
    if task.status not in (Task.PENDING, Task.REJECTED):
        return Response(
            {"detail": "This task cannot be submitted now"},
            status=status.HTTP_400_BAD_REQUEST,
        )

    proof = request.FILES.get("proof")
    if proof is None:
        return Response(
            {"detail": "Upload a screenshot before submitting"},
            status=status.HTTP_400_BAD_REQUEST,
        )
    if proof.size > MAX_PROOF_BYTES:
        return Response(
            {"detail": "Image is too large. Maximum size is 2 MB"},
            status=status.HTTP_400_BAD_REQUEST,
        )
    try:
        serializers.ImageField().run_validation(proof)  # checks it is a real image
    except (serializers.ValidationError, DjangoValidationError):
        return Response(
            {"detail": "Please upload a valid image file (PNG or JPG)"},
            status=status.HTTP_400_BAD_REQUEST,
        )

    task.proof_image = proof
    task.status = Task.SUBMITTED
    task.tl_remark = ""
    task.save()
    return task_response(task, request)


@api_view(["POST"])
def task_review(request, task_id):
    """Team lead approves or rejects a submitted task."""
    user = request.user
    if user.role != User.TL:
        return Response(
            {"detail": "Only team leads can review tasks"},
            status=status.HTTP_403_FORBIDDEN,
        )

    task = Task.objects.filter(id=task_id, assigned_to__tl=user).first()
    if task is None:
        return Response({"detail": "Task not found"}, status=status.HTTP_404_NOT_FOUND)
    if task.status != Task.SUBMITTED:
        return Response(
            {"detail": "Only submitted tasks can be reviewed"},
            status=status.HTTP_400_BAD_REQUEST,
        )

    decision = request.data.get("decision")
    remark = (request.data.get("remark") or "").strip()
    if decision not in (Task.APPROVED, Task.REJECTED):
        return Response(
            {"detail": "Decision must be approved or rejected"},
            status=status.HTTP_400_BAD_REQUEST,
        )
    if decision == Task.REJECTED and not remark:
        return Response(
            {"detail": "Enter a remark when rejecting"},
            status=status.HTTP_400_BAD_REQUEST,
        )

    task.status = decision
    task.tl_remark = remark
    task.save()
    return task_response(task, request)


# ---------- Manager tasks (manager -> team lead) ----------


def manager_task_response(task, request, http_status=status.HTTP_200_OK):
    return Response(
        ManagerTaskSerializer(task, context={"request": request}).data,
        status=http_status,
    )


@api_view(["GET", "POST"])
def manager_task_list(request):
    user = request.user

    if request.method == "GET":
        if user.role == User.ADMIN:
            tasks = ManagerTask.objects.all()
        elif user.role == User.MANAGER:
            tasks = ManagerTask.objects.filter(manager=user)
        elif user.role == User.TL:
            tasks = ManagerTask.objects.filter(tl=user)
        else:
            tasks = ManagerTask.objects.none()
        return Response(
            ManagerTaskSerializer(tasks, many=True, context={"request": request}).data
        )

    # POST: a manager gives a weekly / monthly task to one of their team leads
    if user.role != User.MANAGER:
        return Response(
            {"detail": "Only managers can assign these tasks"},
            status=status.HTTP_403_FORBIDDEN,
        )

    title = (request.data.get("title") or "").strip()
    description = (request.data.get("description") or "").strip()
    period = request.data.get("period") or ManagerTask.WEEKLY
    tl_id = request.data.get("tlId")
    due_date = request.data.get("dueDate")
    if not (title and tl_id and due_date):
        return Response(
            {"detail": "Title, team lead and due date are required"},
            status=status.HTTP_400_BAD_REQUEST,
        )
    if period not in (ManagerTask.WEEKLY, ManagerTask.MONTHLY):
        return Response(
            {"detail": "Period must be weekly or monthly"},
            status=status.HTTP_400_BAD_REQUEST,
        )

    tl = User.objects.filter(id=tl_id, role=User.TL, manager=user).first()
    if tl is None:
        return Response(
            {"detail": "This team lead is not under you"},
            status=status.HTTP_400_BAD_REQUEST,
        )

    try:
        task = ManagerTask.objects.create(
            title=title,
            description=description,
            period=period,
            manager=user,
            tl=tl,
            due_date=due_date,
        )
    except Exception:
        return Response(
            {"detail": "Enter a valid due date (YYYY-MM-DD)"},
            status=status.HTTP_400_BAD_REQUEST,
        )
    task.refresh_from_db()
    return manager_task_response(task, request, status.HTTP_201_CREATED)


@api_view(["POST"])
def manager_task_submit(request, task_id):
    """Team lead sends the report (text + proof image, field name: proof)."""
    user = request.user
    if user.role != User.TL:
        return Response(
            {"detail": "Only team leads can submit reports"},
            status=status.HTTP_403_FORBIDDEN,
        )

    task = ManagerTask.objects.filter(id=task_id, tl=user).first()
    if task is None:
        return Response({"detail": "Task not found"}, status=status.HTTP_404_NOT_FOUND)
    if task.status not in (ManagerTask.PENDING, ManagerTask.REJECTED):
        return Response(
            {"detail": "This task cannot be submitted now"},
            status=status.HTTP_400_BAD_REQUEST,
        )

    report_text = (request.data.get("reportText") or "").strip()
    if not report_text:
        return Response(
            {"detail": "Write the report before submitting"},
            status=status.HTTP_400_BAD_REQUEST,
        )

    proof = request.FILES.get("proof")
    if proof is None:
        return Response(
            {"detail": "Upload a proof image before submitting"},
            status=status.HTTP_400_BAD_REQUEST,
        )
    if proof.size > MAX_PROOF_BYTES:
        return Response(
            {"detail": "Image is too large. Maximum size is 2 MB"},
            status=status.HTTP_400_BAD_REQUEST,
        )
    try:
        serializers.ImageField().run_validation(proof)  # checks it is a real image
    except (serializers.ValidationError, DjangoValidationError):
        return Response(
            {"detail": "Please upload a valid image file (PNG or JPG)"},
            status=status.HTTP_400_BAD_REQUEST,
        )

    task.report_text = report_text
    task.proof_image = proof
    task.status = ManagerTask.SUBMITTED
    task.submitted_at = timezone.now()
    task.manager_remark = ""
    task.save()
    return manager_task_response(task, request)


@api_view(["POST"])
def manager_task_review(request, task_id):
    """Manager approves or rejects a submitted report."""
    user = request.user
    if user.role != User.MANAGER:
        return Response(
            {"detail": "Only managers can review reports"},
            status=status.HTTP_403_FORBIDDEN,
        )

    task = ManagerTask.objects.filter(id=task_id, manager=user).first()
    if task is None:
        return Response({"detail": "Task not found"}, status=status.HTTP_404_NOT_FOUND)
    if task.status != ManagerTask.SUBMITTED:
        return Response(
            {"detail": "Only submitted reports can be reviewed"},
            status=status.HTTP_400_BAD_REQUEST,
        )

    decision = request.data.get("decision")
    remark = (request.data.get("remark") or "").strip()
    if decision not in (ManagerTask.APPROVED, ManagerTask.REJECTED):
        return Response(
            {"detail": "Decision must be approved or rejected"},
            status=status.HTTP_400_BAD_REQUEST,
        )
    if decision == ManagerTask.REJECTED and not remark:
        return Response(
            {"detail": "Enter a remark when rejecting"},
            status=status.HTTP_400_BAD_REQUEST,
        )

    task.status = decision
    task.manager_remark = remark
    task.save()
    return manager_task_response(task, request)


# ---------- Admin ----------


def admin_only(user):
    """A Response if the user is not an admin, else None."""
    if user.role != User.ADMIN:
        return Response(
            {"detail": "Only admin can do this"}, status=status.HTTP_403_FORBIDDEN
        )
    return None


def close_one_day(day):
    """Close one day: absent records, incomplete count, missed visits.
    Safe to run many times for the same day. Sunday is skipped."""
    if day.weekday() == 6:
        return {"absent": 0, "incomplete": 0, "missedVisits": 0}

    absent = 0
    incomplete = 0
    for employee in User.objects.filter(
        role__in=[User.EMPLOYEE, User.TL, User.MANAGER], is_active=True
    ):
        # No absent record for days before the user was added
        if timezone.localtime(employee.date_joined).date() > day:
            continue
        record = Attendance.objects.filter(employee=employee, date=day).first()
        if record is None:
            Attendance.objects.create(
                employee=employee, date=day, status=Attendance.ABSENT
            )
            absent += 1
        elif record.check_out is None and record.status != Attendance.ABSENT:
            incomplete += 1

    missed_visits = ClientVisit.objects.filter(
        status=ClientVisit.SCHEDULED, date__lte=day
    ).update(status=ClientVisit.MISSED)

    return {"absent": absent, "incomplete": incomplete, "missedVisits": missed_visits}


_auto_closed_through = None


def auto_close_past_days():
    """Close every finished day of the last 7 days. A day is finished after
    WORK_HOURS auto_close time (11:30 PM), or once the next day has started."""
    global _auto_closed_through
    now = timezone.localtime()
    through = now.date()
    if to_minutes(now.time()) < to_minutes(settings.WORK_HOURS["auto_close"]):
        through -= timedelta(days=1)
    if _auto_closed_through == through:
        return  # already done for this day since the server started
    for back in range(7):
        close_one_day(through - timedelta(days=back))
    _auto_closed_through = through


@api_view(["POST"])
def close_day(request):
    """End of day auto-mark for the given date (default: today).
    - employee with no attendance record -> absent
    - employee checked in but never checked out -> stays incomplete
    - client visits still scheduled on or before that date -> missed
    """
    denied = admin_only(request.user)
    if denied:
        return denied

    raw_date = request.data.get("date")
    day = parse_date(raw_date) if raw_date else timezone.localdate()
    if day is None:
        return Response(
            {"detail": "Enter a valid date (YYYY-MM-DD)"},
            status=status.HTTP_400_BAD_REQUEST,
        )

    # A day that has not happened yet cannot be closed
    if day > timezone.localdate():
        return Response(
            {"detail": "You cannot close a future date"},
            status=status.HTTP_400_BAD_REQUEST,
        )

      # Sunday is a weekly off: no absent records are created
    if day.weekday() == 6:
        return Response(
            {
                "date": str(day),
                "absent": 0,
                "incomplete": 0,
                "missedVisits": 0,
                "detail": "Sunday is a holiday, nothing to close",
            }
        )

    result = close_one_day(day)
    absent = result["absent"]
    incomplete = result["incomplete"]
    missed_visits = result["missedVisits"]

    return Response(
        {
            "date": str(day),
            "absent": absent,
            "incomplete": incomplete,
            "missedVisits": missed_visits,
        }
    )


@api_view(["GET"])
def salary_report(request):
    """Salary for every employee for ?month=YYYY-MM (default: this month)."""
    denied = admin_only(request.user)
    if denied:
        return denied

    auto_close_past_days()
    month = request.query_params.get("month") or timezone.localdate().strftime("%Y-%m")
    if len(month) != 7 or month[4] != "-" or not (month[:4] + month[5:]).isdigit():
        return Response(
            {"detail": "Month must look like 2026-12"},
            status=status.HTTP_400_BAD_REQUEST,
        )

    rules = settings.SALARY_RULES
    deduct = SalarySetting.get().deduct_late_early
    hours = settings.WORK_HOURS
    office_minutes = max(1, to_minutes(hours["end"]) - to_minutes(hours["start"]))
    rows = []
    for employee in User.objects.filter(
        role__in=[User.EMPLOYEE, User.TL, User.MANAGER]
    ).order_by("id"):
        records = Attendance.objects.filter(
            employee=employee, date__startswith=month
        )
        present = records.filter(status=Attendance.PRESENT).count()
        incomplete = records.filter(status=Attendance.INCOMPLETE).count()
        absent = records.filter(status=Attendance.ABSENT).count()

        payable_days = min(
            rules["working_days_per_month"],
            present + incomplete * rules["incomplete_day_count"],
        )
        monthly = float(employee.monthly_salary)
        earned = monthly / rules["working_days_per_month"] * payable_days

        # Rejected tasks are counted by the due date month
        if employee.role == User.TL:
            # A team lead's work is the tasks the manager gave
            rejected = ManagerTask.objects.filter(
                tl=employee,
                status=ManagerTask.REJECTED,
                due_date__startswith=month,
            ).count()
        else:
            rejected = Task.objects.filter(
                assigned_to=employee,
                status=Task.REJECTED,
                due_date__startswith=month,
            ).count()
        penalty = monthly * rules["rejected_task_penalty_percent"] * rejected / 100

        # Late / early out minutes cut (only when the admin setting is ON)
        sums = records.aggregate(
            late=Sum("late_minutes"), early=Sum("early_out_minutes")
        )
        late_early = (sums["late"] or 0) + (sums["early"] or 0)
        late_cut = 0
        if deduct:
            per_minute = monthly / rules["working_days_per_month"] / office_minutes
            late_cut = per_minute * late_early

        rows.append(
            {
                "employeeId": employee.id,
                "role": employee.role,
                "name": employee.first_name,
                "monthlySalary": monthly,
                "presentDays": present,
                "incompleteDays": incomplete,
                "absentDays": absent,
                "payableDays": payable_days,
                "rejectedTasks": rejected,
                "earned": round(earned, 2),
                "penalty": round(penalty, 2),
                "lateEarlyMinutes": late_early,
                "lateEarlyCut": round(late_cut, 2),
                "net": round(max(0, earned - penalty - late_cut), 2),
            }
        )

    return Response(
        {
            "month": month,
            "rules": {
                "workingDaysPerMonth": rules["working_days_per_month"],
                "incompleteDayCount": rules["incomplete_day_count"],
                "rejectedTaskPenaltyPercent": rules["rejected_task_penalty_percent"],
                "deductLateEarly": deduct,
            },
            "rows": rows,
            "totalNet": round(sum(r["net"] for r in rows), 2),
        }
    )



@api_view(["GET", "POST"])
def salary_setting(request):
    """Admin only: read or change the salary options."""
    denied = admin_only(request.user)
    if denied:
        return denied

    setting = SalarySetting.get()
    if request.method == "POST":
        value = request.data.get("deductLateEarly")
        if not isinstance(value, bool):
            return Response(
                {"detail": "deductLateEarly must be true or false"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        setting.deduct_late_early = value
        setting.save()
    return Response({"deductLateEarly": setting.deduct_late_early})