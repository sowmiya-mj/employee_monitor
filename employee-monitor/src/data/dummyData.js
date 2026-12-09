// Dummy data for the Employee Monitoring System (frontend only)

// Office location and allowed check-in radius (in meters)
export const OFFICE = {
  name: "Thiran Head Office",
  latitude: 11.0168,
  longitude: 76.9558,
  radiusMeters: 100,
};

// Users with roles: admin, tl (team lead), employee
export const users = [
  { id: 1, name: "Admin Kumar", role: "admin", email: "admin@company.com", password: "admin123" },
  { id: 2, name: "Ravi TL", role: "tl", email: "ravi@company.com", password: "tl123" },
  { id: 3, name: "Meena TL", role: "tl", email: "meena@company.com", password: "tl123" },
  { id: 4, name: "Priya", role: "employee", email: "priya@company.com", password: "emp123", tlId: 2, monthlySalary: 30000 },
  { id: 5, name: "Arun", role: "employee", email: "arun@company.com", password: "emp123", tlId: 2, monthlySalary: 28000 },
  { id: 6, name: "Divya", role: "employee", email: "divya@company.com", password: "emp123", tlId: 3, monthlySalary: 32000 },
  { id: 7, name: "Karthik", role: "employee", email: "karthik@company.com", password: "emp123", tlId: 3, monthlySalary: 26000 },
];

// Task status: pending | submitted | approved | rejected
export const tasks = [
  {
    id: 1,
    title: "Design login page",
    description: "Create the login page UI with validation",
    assignedTo: 4,
    assignedBy: 2,
    dueDate: "2026-12-05",
    status: "approved",
    proofImage: "https://placehold.co/400x250?text=Login+Page+Screenshot",
    tlRemark: "Looks good",
  },
  {
    id: 2,
    title: "Create dashboard API",
    description: "Build REST endpoints for dashboard data",
    assignedTo: 5,
    assignedBy: 2,
    dueDate: "2026-12-06",
    status: "submitted",
    proofImage: "https://placehold.co/400x250?text=API+Test+Screenshot",
    tlRemark: "",
  },
  {
    id: 3,
    title: "Fix report bugs",
    description: "Fix the alignment issues in the monthly report",
    assignedTo: 6,
    assignedBy: 3,
    dueDate: "2026-12-04",
    status: "pending",
    proofImage: null,
    tlRemark: "",
  },
  {
    id: 4,
    title: "Write unit tests",
    description: "Add unit tests for the payment module",
    assignedTo: 7,
    assignedBy: 3,
    dueDate: "2026-12-03",
    status: "rejected",
    proofImage: "https://placehold.co/400x250?text=Test+Screenshot",
    tlRemark: "Proof is not clear, please upload again",
  },
];

// Attendance status: present | absent | incomplete (checked in but no check-out)
export const attendance = [
  { id: 1, employeeId: 4, date: "2026-11-30", checkIn: "09:05", checkOut: "18:10", status: "present", distanceMeters: 20 },
  { id: 2, employeeId: 5, date: "2026-11-30", checkIn: "09:20", checkOut: null, status: "incomplete", distanceMeters: 45 },
  { id: 3, employeeId: 6, date: "2026-11-30", checkIn: null, checkOut: null, status: "absent", distanceMeters: null },
  { id: 4, employeeId: 7, date: "2026-11-30", checkIn: "09:00", checkOut: "18:00", status: "present", distanceMeters: 10 },
];

// Client visits: employee checks in at the client location
// Visit status: scheduled | completed | missed
export const clients = [
  { id: 1, name: "ABC Textiles", latitude: 11.0183, longitude: 76.9725, radiusMeters: 100 },
  { id: 2, name: "Sri Traders", latitude: 11.0041, longitude: 76.9610, radiusMeters: 100 },
];

export const clientVisits = [
  { id: 1, employeeId: 4, clientId: 1, date: "2026-12-02", status: "completed", checkInTime: "11:30", distanceMeters: 35 },
  { id: 2, employeeId: 5, clientId: 2, date: "2026-12-02", status: "missed", checkInTime: null, distanceMeters: null },
  { id: 3, employeeId: 6, clientId: 1, date: "2026-12-03", status: "scheduled", checkInTime: null, distanceMeters: null },
];

// Salary rules used for dummy calculation
export const SALARY_RULES = {
  workingDaysPerMonth: 26,
  incompleteDayCount: 0.5, // incomplete attendance counts as half day
  rejectedTaskPenaltyPercent: 2, // percent of salary cut per rejected task
};