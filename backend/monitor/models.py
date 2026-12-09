from django.contrib.auth.models import AbstractUser
from django.db import models


class User(AbstractUser):
    """Custom user. The email is used to log in."""

    ADMIN = "admin"
    MANAGER = "manager"
    TL = "tl"
    EMPLOYEE = "employee"
    ROLE_CHOICES = [
        (ADMIN, "Admin"),
        (MANAGER, "Manager"),
        (TL, "Team lead"),
        (EMPLOYEE, "Employee"),
    ]

    role = models.CharField(max_length=10, choices=ROLE_CHOICES, default=EMPLOYEE)
    # Only for employees: the team lead they report to
    tl = models.ForeignKey(
        "self",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="team_members",
        limit_choices_to={"role": "tl"},
    )
    # Only for team leads: the manager they report to
    manager = models.ForeignKey(
        "self",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="team_leads",
        limit_choices_to={"role": "manager"},
    )
    monthly_salary = models.DecimalField(max_digits=10, decimal_places=2, default=0)

    def __str__(self):
        return f"{self.get_full_name() or self.username} ({self.role})"


class Client(models.Model):
    name = models.CharField(max_length=120)
    latitude = models.FloatField()
    longitude = models.FloatField()
    radius_meters = models.PositiveIntegerField(default=100)

    def __str__(self):
        return self.name


class Attendance(models.Model):
    PRESENT = "present"
    INCOMPLETE = "incomplete"
    ABSENT = "absent"
    STATUS_CHOICES = [
        (PRESENT, "Present"),
        (INCOMPLETE, "Incomplete"),
        (ABSENT, "Absent"),
    ]

    employee = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="attendance_records"
    )
    date = models.DateField()
    check_in = models.TimeField(null=True, blank=True)
    check_out = models.TimeField(null=True, blank=True)
    status = models.CharField(max_length=10, choices=STATUS_CHOICES, default=INCOMPLETE)
    distance_meters = models.PositiveIntegerField(null=True, blank=True)
    late_minutes = models.PositiveIntegerField(default=0)
    early_out_minutes = models.PositiveIntegerField(default=0)
    late_reason = models.CharField(max_length=200, blank=True)

    class Meta:
        ordering = ["-date"]
        constraints = [
            models.UniqueConstraint(
                fields=["employee", "date"], name="one_attendance_per_day"
            )
        ]

    def __str__(self):
        return f"{self.employee} {self.date} {self.status}"


class Task(models.Model):
    PENDING = "pending"
    SUBMITTED = "submitted"
    APPROVED = "approved"
    REJECTED = "rejected"
    STATUS_CHOICES = [
        (PENDING, "Pending"),
        (SUBMITTED, "Submitted"),
        (APPROVED, "Approved"),
        (REJECTED, "Rejected"),
    ]

    title = models.CharField(max_length=200)
    description = models.TextField(blank=True)
    assigned_to = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="tasks"
    )
    assigned_by = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="tasks_assigned"
    )
    due_date = models.DateField()
    status = models.CharField(max_length=10, choices=STATUS_CHOICES, default=PENDING)
    proof_image = models.ImageField(upload_to="proofs/", null=True, blank=True)
    tl_remark = models.CharField(max_length=300, blank=True)
    # Set when a team lead creates this task for an employee under a manager's task
    parent = models.ForeignKey(
        "ManagerTask",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="subtasks",
    )

    class Meta:
        ordering = ["-id"]

    def __str__(self):
        return self.title


class ManagerTask(models.Model):
    """A weekly or monthly task a manager gives to a team lead."""

    WEEKLY = "weekly"
    MONTHLY = "monthly"
    PERIOD_CHOICES = [
        (WEEKLY, "Weekly"),
        (MONTHLY, "Monthly"),
    ]

    PENDING = "pending"
    SUBMITTED = "submitted"
    APPROVED = "approved"
    REJECTED = "rejected"
    STATUS_CHOICES = [
        (PENDING, "Pending"),
        (SUBMITTED, "Submitted"),
        (APPROVED, "Approved"),
        (REJECTED, "Rejected"),
    ]

    title = models.CharField(max_length=200)
    description = models.TextField(blank=True)
    period = models.CharField(max_length=10, choices=PERIOD_CHOICES, default=WEEKLY)
    manager = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="manager_tasks_given"
    )
    tl = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="manager_tasks"
    )
    due_date = models.DateField()
    status = models.CharField(max_length=10, choices=STATUS_CHOICES, default=PENDING)

    # Report sent by the team lead
    report_text = models.TextField(blank=True)
    proof_image = models.ImageField(upload_to="reports/", null=True, blank=True)
    submitted_at = models.DateTimeField(null=True, blank=True)

    # Manager's decision
    manager_remark = models.CharField(max_length=300, blank=True)

    class Meta:
        ordering = ["-id"]

    def __str__(self):
        return f"{self.title} ({self.period})"


class ClientVisit(models.Model):
    SCHEDULED = "scheduled"
    COMPLETED = "completed"
    MISSED = "missed"
    STATUS_CHOICES = [
        (SCHEDULED, "Scheduled"),
        (COMPLETED, "Completed"),
        (MISSED, "Missed"),
    ]

    employee = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="client_visits"
    )
    client = models.ForeignKey(
        Client, on_delete=models.CASCADE, related_name="visits"
    )
    date = models.DateField()
    status = models.CharField(max_length=10, choices=STATUS_CHOICES, default=SCHEDULED)
    check_in_time = models.TimeField(null=True, blank=True)
    distance_meters = models.PositiveIntegerField(null=True, blank=True)
    # Set when a team lead gives a manager's meeting to this employee
    parent = models.ForeignKey(
        "ManagerVisit",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="assigned_visits",
    )

    class Meta:
        ordering = ["-date"]

    def __str__(self):
        return f"{self.employee} -> {self.client} on {self.date}"


class ManagerVisit(models.Model):
    """A client meeting a manager gives to a team lead. The team lead then
    assigns it to employees (each employee gets a ClientVisit)."""

    manager = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="manager_visits_given"
    )
    tl = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="manager_visits"
    )
    client = models.ForeignKey(
        Client, on_delete=models.CASCADE, related_name="manager_visits"
    )
    date = models.DateField()
    note = models.CharField(max_length=300, blank=True)

    class Meta:
        ordering = ["-date", "-id"]

    def __str__(self):
        return f"{self.manager} -> {self.tl}: {self.client} on {self.date}"


class SalarySetting(models.Model):
    """One row of salary options that the admin can change."""

    # When ON, late and early out minutes are cut from the salary
    deduct_late_early = models.BooleanField(default=False)

    @classmethod
    def get(cls):
        setting, _ = cls.objects.get_or_create(pk=1)
        return setting

    def __str__(self):
        return f"Salary setting (late/early cut: {self.deduct_late_early})"