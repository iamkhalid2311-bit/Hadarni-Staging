export type ScenarioKey = "A" | "B" | "C" | "D";

export interface PreviewScenario {
  key: ScenarioKey;
  label: string;
  summary: string;
  coursesCount: number;
  studentsCount: number;
  activeSessionsCount: number;
  highSecurityAlertsCount: number;
  pendingRecoveriesCount: number;
  showConfirmedBanner: boolean;
}

export const PREVIEW_INSTRUCTOR = {
  name: "د. أحمد عبد الرحمن (نموذج معاينة)",
  email: "instructor-preview@hadarni.example",
} as const;

export const PREVIEW_SCENARIOS: Record<ScenarioKey, PreviewScenario> = {
  A: {
    key: "A",
    label: "A: محاضر نشط",
    summary: "1 مادة • 23 طالباً • 0 جلسة نشطة • 1 تنبيه عالي • 2 استعادة",
    coursesCount: 1,
    studentsCount: 23,
    activeSessionsCount: 0,
    highSecurityAlertsCount: 1,
    pendingRecoveriesCount: 2,
    showConfirmedBanner: false,
  },
  B: {
    key: "B",
    label: "B: جلسة نشطة",
    summary: "3 مواد • 67 طالباً • 1 جلسة نشطة • 1 تنبيه عالي • 1 استعادة",
    coursesCount: 3,
    studentsCount: 67,
    activeSessionsCount: 1,
    highSecurityAlertsCount: 1,
    pendingRecoveriesCount: 1,
    showConfirmedBanner: false,
  },
  C: {
    key: "C",
    label: "C: حالة مستقرة",
    summary: "2 مادة • 31 طالباً • 0 جلسات نشطة • 0 تنبيهات • شارة تأكيد",
    coursesCount: 2,
    studentsCount: 31,
    activeSessionsCount: 0,
    highSecurityAlertsCount: 0,
    pendingRecoveriesCount: 0,
    showConfirmedBanner: true,
  },
  D: {
    key: "D",
    label: "D: محاضر جديد",
    summary: "0 مواد • 0 طلاب • 0 جلسات • 0 تنبيهات • ترحيب البداية",
    coursesCount: 0,
    studentsCount: 0,
    activeSessionsCount: 0,
    highSecurityAlertsCount: 0,
    pendingRecoveriesCount: 0,
    showConfirmedBanner: false,
  },
};

export interface PreviewDestination {
  id: string;
  title: string;
  targetPath: string;
  note: string;
}

export const PREVIEW_DESTINATIONS: Record<string, PreviewDestination> = {
  courses: {
    id: "courses",
    title: "موادي الدراسية",
    targetPath: "/instructor/courses",
    note: "يفتح صفحة إدارة المواد والأرشيف وإضافة المقررات الدراسية.",
  },
  students: {
    id: "students",
    title: "طلابي",
    targetPath: "/instructor/students",
    note: "يفتح دليل الطلاب واستيراد كشوف Excel وإدارة القيود.",
  },
  attendance: {
    id: "attendance",
    title: "الجلسات والحضور",
    targetPath: "/instructor/attendance",
    note: "يفتح صفحة إدارة جلسات الحضور وسجل المحاضرات أو متابعة الجلسة المفتوحة.",
  },
  security: {
    id: "security",
    title: "مركز الأمان والتنبيهات",
    targetPath: "/instructor/security",
    note: "يفتح سجل الأحداث الأمنية عالية الخطورة لمراجعتها وتوثيق الإجراء.",
  },
  recovery: {
    id: "recovery",
    title: "طلبات استعادة البصمة",
    targetPath: "/instructor/security (تبويب الاستعادة)",
    note: "يفتح قائمة طلبات الطلاب المعلّقة لإعادة ربط البصمة بعد التحقق من الهوية.",
  },
  analytics: {
    id: "analytics",
    title: "التقارير والتحليلات",
    targetPath: "/instructor/analytics",
    note: "يفتح ملخص الجلسات ومؤشرات الحضور عبر المواد النشطة.",
  },
  logout: {
    id: "logout",
    title: "مثال بصري لتسجيل الخروج",
    targetPath: "معاينة شكلية فقط (بلا تنفيذ فعلي)",
    note: "في التطبيق الحقيقي يُنهي الجلسة بأمان عبر الخادم؛ في وضع المعاينة لا يتم أي تسجيل خروج فعلي.",
  },
};
