from rest_framework import serializers

from .models import (
    Attendance,
    Client,
    ClientVisit,
    ManagerTask,
    ManagerVisit,
    Task,
    User,
)


class UserSerializer(serializers.ModelSerializer):
    """User data in the same shape the React app already uses."""

    name = serializers.CharField(source="first_name")
    tlId = serializers.IntegerField(source="tl_id", allow_null=True)
    managerId = serializers.IntegerField(source="manager_id", read_only=True)
    monthlySalary = serializers.DecimalField(
        source="monthly_salary", max_digits=10, decimal_places=2, coerce_to_string=False
    )
    isActive = serializers.BooleanField(source="is_active", read_only=True)

    class Meta:
        model = User
        fields = [
            "id", "name", "email", "role", "tlId", "managerId",
            "monthlySalary", "isActive",
        ]

TIME_FORMAT = "%H:%M"


class ClientSerializer(serializers.ModelSerializer):
    radiusMeters = serializers.IntegerField(source="radius_meters")

    class Meta:
        model = Client
        fields = ["id", "name", "latitude", "longitude", "radiusMeters"]


class AttendanceSerializer(serializers.ModelSerializer):
    employeeId = serializers.IntegerField(source="employee_id")
    checkIn = serializers.TimeField(source="check_in", format=TIME_FORMAT)
    checkOut = serializers.TimeField(source="check_out", format=TIME_FORMAT)
    distanceMeters = serializers.IntegerField(source="distance_meters")
    lateMinutes = serializers.IntegerField(source="late_minutes", read_only=True)
    earlyOutMinutes = serializers.IntegerField(
        source="early_out_minutes", read_only=True
    )
    lateReason = serializers.CharField(source="late_reason", read_only=True)

    class Meta:
        model = Attendance
        fields = [
            "id", "employeeId", "date", "checkIn", "checkOut",
            "status", "distanceMeters", "lateMinutes", "earlyOutMinutes",
            "lateReason",
        ]


class ClientVisitSerializer(serializers.ModelSerializer):
    employeeId = serializers.IntegerField(source="employee_id")
    clientId = serializers.IntegerField(source="client_id")
    checkInTime = serializers.TimeField(source="check_in_time", format=TIME_FORMAT)
    distanceMeters = serializers.IntegerField(source="distance_meters")
    parentId = serializers.IntegerField(source="parent_id", read_only=True)

    class Meta:
        model = ClientVisit
        fields = [
            "id", "employeeId", "clientId", "date", "status",
            "checkInTime", "distanceMeters", "parentId",
        ]


class TaskSerializer(serializers.ModelSerializer):
    assignedTo = serializers.IntegerField(source="assigned_to_id")
    assignedBy = serializers.IntegerField(source="assigned_by_id")
    dueDate = serializers.DateField(source="due_date")
    tlRemark = serializers.CharField(source="tl_remark")
    proofImage = serializers.SerializerMethodField()
    parentId = serializers.IntegerField(source="parent_id", read_only=True)

    class Meta:
        model = Task
        fields = [
            "id", "title", "description", "assignedTo", "assignedBy",
            "dueDate", "status", "proofImage", "tlRemark", "parentId",
        ]

    def get_proofImage(self, task):
        """Full URL of the uploaded screenshot, or null."""
        if not task.proof_image:
            return None
        request = self.context.get("request")
        url = task.proof_image.url
        return request.build_absolute_uri(url) if request else url
    

class ManagerTaskSerializer(serializers.ModelSerializer):
    """Weekly / monthly task from a manager to a team lead, with the TL's report."""

    managerId = serializers.IntegerField(source="manager_id", read_only=True)
    tlId = serializers.IntegerField(source="tl_id", read_only=True)
    dueDate = serializers.DateField(source="due_date")
    reportText = serializers.CharField(source="report_text", read_only=True)
    proofImage = serializers.SerializerMethodField()
    submittedAt = serializers.DateTimeField(source="submitted_at", read_only=True)
    managerRemark = serializers.CharField(source="manager_remark", read_only=True)
    subtaskCount = serializers.SerializerMethodField()

    class Meta:
        model = ManagerTask
        fields = [
            "id", "title", "description", "period", "managerId", "tlId",
            "dueDate", "status", "reportText", "proofImage", "submittedAt",
            "managerRemark", "subtaskCount",
        ]

    def get_proofImage(self, task):
        """Full URL of the uploaded proof, or null."""
        if not task.proof_image:
            return None
        request = self.context.get("request")
        url = task.proof_image.url
        return request.build_absolute_uri(url) if request else url

    def get_subtaskCount(self, task):
        return task.subtasks.count()


class ManagerVisitSerializer(serializers.ModelSerializer):
    """Client meeting from a manager to a team lead, with how far the team lead
    has passed it on to employees."""

    managerId = serializers.IntegerField(source="manager_id", read_only=True)
    tlId = serializers.IntegerField(source="tl_id", read_only=True)
    clientId = serializers.IntegerField(source="client_id", read_only=True)
    assignedEmployeeIds = serializers.SerializerMethodField()
    assignedCount = serializers.SerializerMethodField()
    completedCount = serializers.SerializerMethodField()
    status = serializers.SerializerMethodField()

    class Meta:
        model = ManagerVisit
        fields = [
            "id", "managerId", "tlId", "clientId", "date", "note",
            "assignedEmployeeIds", "assignedCount", "completedCount", "status",
        ]

    def get_assignedEmployeeIds(self, visit):
        return [v.employee_id for v in visit.assigned_visits.all()]

    def get_assignedCount(self, visit):
        return visit.assigned_visits.count()

    def get_completedCount(self, visit):
        return visit.assigned_visits.filter(status="completed").count()

    def get_status(self, visit):
        # pending = TL has not assigned it yet, assigned = employees are on it,
        # completed = every assigned employee finished the visit
        assigned = visit.assigned_visits.count()
        if assigned == 0:
            return "pending"
        done = visit.assigned_visits.filter(status="completed").count()
        return "completed" if done == assigned else "assigned"