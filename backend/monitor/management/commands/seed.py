from datetime import date, time

from django.core.management.base import BaseCommand

from monitor.models import Attendance, Client, ClientVisit, Task, User

USERS = [
    # name, role, email, password, tl email, monthly salary
    ("Admin Kumar", "admin", "admin@company.com", "admin123", None, 0),
    ("Ravi TL", "tl", "ravi@company.com", "tl123", None, 0),
    ("Meena TL", "tl", "meena@company.com", "tl123", None, 0),
    ("Priya", "employee", "priya@company.com", "emp123", "ravi@company.com", 30000),
    ("Arun", "employee", "arun@company.com", "emp123", "ravi@company.com", 28000),
    ("Divya", "employee", "divya@company.com", "emp123", "meena@company.com", 32000),
    ("Karthik", "employee", "karthik@company.com", "emp123", "meena@company.com", 26000),
]

CLIENTS = [
    ("ABC Textiles", 11.0183, 76.9725, 100),
    ("Sri Traders", 11.0041, 76.9610, 100),
]


class Command(BaseCommand):
    help = "Create demo users, clients, tasks, visits and attendance"

    def add_arguments(self, parser):
        parser.add_argument(
            "--reset",
            action="store_true",
            help="Delete all existing demo data first",
        )

    def handle(self, *args, **options):
        if options["reset"]:
            Attendance.objects.all().delete()
            ClientVisit.objects.all().delete()
            Task.objects.all().delete()
            Client.objects.all().delete()
            User.objects.all().delete()
            self.stdout.write("Old data deleted")

        # Users (the email is also the username)
        by_email = {}
        for name, role, email, password, _tl, salary in USERS:
            user, _ = User.objects.get_or_create(username=email)
            user.email = email
            user.first_name = name
            user.role = role
            user.monthly_salary = salary
            user.is_staff = role == "admin"
            user.is_superuser = role == "admin"
            user.set_password(password)
            user.save()
            by_email[email] = user

        for _name, _role, email, _pw, tl_email, _salary in USERS:
            if tl_email:
                by_email[email].tl = by_email[tl_email]
                by_email[email].save()

        # Clients
        clients = []
        for name, lat, lng, radius in CLIENTS:
            client, _ = Client.objects.update_or_create(
                name=name,
                defaults={"latitude": lat, "longitude": lng, "radius_meters": radius},
            )
            clients.append(client)

        priya = by_email["priya@company.com"]
        arun = by_email["arun@company.com"]
        divya = by_email["divya@company.com"]
        karthik = by_email["karthik@company.com"]
        ravi = by_email["ravi@company.com"]
        meena = by_email["meena@company.com"]

        # Tasks and visits are only created once
        if not Task.objects.exists():
            Task.objects.create(
                title="Design login page",
                description="Create the login page UI with validation",
                assigned_to=priya, assigned_by=ravi, due_date=date(2026, 12, 5),
                status="approved", tl_remark="Looks good",
            )
            Task.objects.create(
                title="Create dashboard API",
                description="Build REST endpoints for dashboard data",
                assigned_to=arun, assigned_by=ravi, due_date=date(2026, 12, 6),
                status="submitted",
            )
            Task.objects.create(
                title="Fix report bugs",
                description="Fix the alignment issues in the monthly report",
                assigned_to=divya, assigned_by=meena, due_date=date(2026, 12, 4),
                status="pending",
            )
            Task.objects.create(
                title="Write unit tests",
                description="Add unit tests for the payment module",
                assigned_to=karthik, assigned_by=meena, due_date=date(2026, 12, 3),
                status="rejected", tl_remark="Proof is not clear, please upload again",
            )

        if not ClientVisit.objects.exists():
            ClientVisit.objects.create(
                employee=priya, client=clients[0], date=date(2026, 12, 2),
                status="completed", check_in_time=time(11, 30), distance_meters=35,
            )
            ClientVisit.objects.create(
                employee=arun, client=clients[1], date=date(2026, 12, 2),
                status="missed",
            )
            ClientVisit.objects.create(
                employee=divya, client=clients[0], date=date(2026, 12, 3),
                status="scheduled",
            )

        if not Attendance.objects.exists():
            day = date(2026, 11, 30)
            Attendance.objects.create(
                employee=priya, date=day, check_in=time(9, 5), check_out=time(18, 10),
                status="present", distance_meters=20,
            )
            Attendance.objects.create(
                employee=arun, date=day, check_in=time(9, 20),
                status="incomplete", distance_meters=45,
            )
            Attendance.objects.create(employee=divya, date=day, status="absent")
            Attendance.objects.create(
                employee=karthik, date=day, check_in=time(9, 0), check_out=time(18, 0),
                status="present", distance_meters=10,
            )

        self.stdout.write(self.style.SUCCESS(
            f"Seed done: {User.objects.count()} users, {Client.objects.count()} clients, "
            f"{Task.objects.count()} tasks, {ClientVisit.objects.count()} visits, "
            f"{Attendance.objects.count()} attendance records"
        ))