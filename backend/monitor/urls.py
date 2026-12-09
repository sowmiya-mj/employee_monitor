from django.urls import path

from . import views

urlpatterns = [
    path("login/", views.login),
    path("logout/", views.logout),
    path("me/", views.me),
    path("users/", views.user_list),
    path("users/create/", views.create_user),
    path("users/<int:user_id>/", views.update_user),
    path("office/", views.office),
    path("clients/", views.client_list),
    path("attendance/", views.attendance_list),
    path("attendance/check-in/", views.attendance_check_in),
    path("attendance/check-out/", views.attendance_check_out),
    path("tasks/", views.task_list),
    path("tasks/<int:task_id>/submit/", views.task_submit),
    path("tasks/<int:task_id>/review/", views.task_review),
    path("manager-visits/", views.manager_visit_list),
    path("manager-visits/<int:visit_id>/assign/", views.manager_visit_assign),
    path("manager-tasks/", views.manager_task_list),
    path("manager-tasks/<int:task_id>/submit/", views.manager_task_submit),
    path("manager-tasks/<int:task_id>/review/", views.manager_task_review),
    path("admin/close-day/", views.close_day),
    path("admin/salary/", views.salary_report),
    path("admin/salary-setting/", views.salary_setting),
    path("visits/", views.visit_list),
    path("visits/<int:visit_id>/check-in/", views.visit_check_in),
]