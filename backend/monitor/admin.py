from django.contrib import admin
from django.contrib.auth.admin import UserAdmin

from .models import Attendance, Client, ClientVisit, Task, User


@admin.register(User)
class MonitorUserAdmin(UserAdmin):
    list_display = ("username", "first_name", "role", "manager", "tl", "monthly_salary")
    list_filter = ("role",)
    fieldsets = UserAdmin.fieldsets + (
        ("Employee Monitor", {"fields": ("role", "manager", "tl", "monthly_salary")}),    )
    add_fieldsets = UserAdmin.add_fieldsets + (
        (
            "Employee Monitor",
            {"fields": ("first_name", "email", "role", "manager", "tl", "monthly_salary")},        ),
    )


admin.site.register(Client)
admin.site.register(Attendance)
admin.site.register(ClientVisit)
admin.site.register(Task)
