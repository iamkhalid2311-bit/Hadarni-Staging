export type V2ScenarioKey = "A" | "B" | "C" | "D";

export interface V2Scenario {
  key: V2ScenarioKey;
  shortLabel: string;
  label: string;
  coursesCount: number;
  studentsCount: number;
  activeSessionsCount: number;
  highSecurityAlertsCount: number;
  pendingRecoveriesCount: number;
  showConfirmedBanner: boolean;
}

export const V2_INSTRUCTOR = {
  name: "د. أحمد عبد الرحمن",
  shortName: "د. أحمد",
  initial: "أ",
  email: "instructor-preview@hadarni.example",
  roleLabel: "بوابة المحاضر",
} as const;

export const V2_SCENARIOS: Record<V2ScenarioKey, V2Scenario> = {
  A: {
    key: "A",
    shortLabel: "محاضر نشط",
    label: "A: محاضر نشط",
    coursesCount: 1,
    studentsCount: 23,
    activeSessionsCount: 0,
    highSecurityAlertsCount: 1,
    pendingRecoveriesCount: 2,
    showConfirmedBanner: false,
  },
  B: {
    key: "B",
    shortLabel: "جلسة نشطة",
    label: "B: جلسة نشطة",
    coursesCount: 3,
    studentsCount: 67,
    activeSessionsCount: 1,
    highSecurityAlertsCount: 1,
    pendingRecoveriesCount: 1,
    showConfirmedBanner: false,
  },
  C: {
    key: "C",
    shortLabel: "حالة مستقرة",
    label: "C: حالة مستقرة",
    coursesCount: 2,
    studentsCount: 31,
    activeSessionsCount: 0,
    highSecurityAlertsCount: 0,
    pendingRecoveriesCount: 0,
    showConfirmedBanner: true,
  },
  D: {
    key: "D",
    shortLabel: "محاضر جديد",
    label: "D: محاضر جديد",
    coursesCount: 0,
    studentsCount: 0,
    activeSessionsCount: 0,
    highSecurityAlertsCount: 0,
    pendingRecoveriesCount: 0,
    showConfirmedBanner: false,
  },
};

export type V2DestinationId =
  | "courses"
  | "students"
  | "attendance"
  | "security"
  | "recovery"
  | "analytics"
  | "logout";

export interface V2Destination {
  id: V2DestinationId;
  title: string;
  navLabel: string;
  targetPath: string;
  description: string;
  group: "core" | "governance";
}

export const V2_DESTINATIONS: Record<V2DestinationId, V2Destination> = {
  attendance: {
    id: "attendance",
    title: "الجلسات والحضور",
    navLabel: "الجلسات",
    targetPath: "/instructor/attendance",
    description: "إدارة جلسات الحضور وسجل المحاضرات السابقة والوصول إلى الجلسة الجارية.",
    group: "core",
  },
  courses: {
    id: "courses",
    title: "موادي الدراسية",
    navLabel: "المواد",
    targetPath: "/instructor/courses",
    description: "إنشاء المقررات الدراسية وتنظيم الأرشيف ومتابعة الشعب المرتبطة.",
    group: "core",
  },
  students: {
    id: "students",
    title: "الطلاب",
    navLabel: "الطلاب",
    targetPath: "/instructor/students",
    description: "دليل الطلاب واستيراد كشوف Excel ومراجعة حالة القيد والأجهزة.",
    group: "core",
  },
  security: {
    id: "security",
    title: "الأمان والتنبيهات",
    navLabel: "الأمان",
    targetPath: "/instructor/security",
    description: "مراجعة الأحداث الأمنية عالية الخطورة وسجل التحقق من سلامة الجلسات.",
    group: "governance",
  },
  recovery: {
    id: "recovery",
    title: "طلبات استعادة البصمة",
    navLabel: "الاستعادة",
    targetPath: "/instructor/security?tab=recovery",
    description: "قائمة طلبات الطلاب المعلّقة لإعادة ربط البصمة بعد التحقق من الهوية.",
    group: "governance",
  },
  analytics: {
    id: "analytics",
    title: "التقارير والتحليلات",
    navLabel: "التقارير",
    targetPath: "/instructor/analytics",
    description: "ملخصات الحضور ومؤشرات الأداء عبر المقررات الدراسية النشطة.",
    group: "governance",
  },
  logout: {
    id: "logout",
    title: "معاينة تسجيل الخروج",
    navLabel: "تسجيل الخروج",
    targetPath: "معاينة تصميمية فقط (بلا تنفيذ فعلي)",
    description: "في التطبيق الفعلي يُنهي الجلسة بأمان عبر الخادم؛ في هذه المعاينة لا يتم أي تسجيل خروج.",
    group: "governance",
  },
};

export const V2_NAV_DESTINATIONS: V2DestinationId[] = [
  "courses",
  "students",
  "attendance",
  "security",
  "analytics",
];
