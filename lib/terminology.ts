export type ProfessionalTitle = "teacher" | "lecturer" | "faculty" | "other";

export const PROFESSIONAL_TITLE_OPTIONS: ReadonlyArray<{
  value: ProfessionalTitle;
  label: string;
  hint: string;
}> = [
  {
    value: "lecturer",
    label: "محاضر",
    hint: "مناسب للمحاضرات الجامعية والمعاهد التدريبية",
  },
  {
    value: "teacher",
    label: "معلم",
    hint: "مناسب للمدارس والفصول الدراسية",
  },
  {
    value: "faculty",
    label: "عضو هيئة تدريس",
    hint: "مناسب للأقسام الأكاديمية والدراسات العليا",
  },
  {
    value: "other",
    label: "صفة أخرى",
    hint: "صياغة محايدة تناسب المدربين والمشرفين",
  },
];

export interface HadarniTerminology {
  title: ProfessionalTitle;
  titleLabel: string;
  workspaceBadge: string;
  portalAriaLabel: string;
  defaultDisplayName: string;
  nav: {
    overview: string;
    courses: string;
    students: string;
    attendance: string;
    security: string;
    analytics: string;
  };
  dashboard: {
    eyebrow: string;
    greetingPrefix: string;
    subtitle: string;
    coursesStat: string;
    studentsStat: string;
    sessionsStat: string;
    primarySessionCta: string;
  };
  courses: {
    singular: string;
    plural: string;
    addCta: string;
    emptyTitle: string;
    emptyBody: string;
  };
  students: {
    singular: string;
    plural: string;
    pageSubtitle: string;
  };
  attendance: {
    sessionsTitle: string;
    pageSubtitle: string;
  };
  security: {
    pageSubtitle: string;
  };
  analytics: {
    pageSubtitle: string;
  };
  auth: {
    loginSubtitle: string;
    signupSubtitle: string;
    namePlaceholder: string;
  };
}

const TERMINOLOGY_MAP: Record<ProfessionalTitle, HadarniTerminology> = {
  lecturer: {
    title: "lecturer",
    titleLabel: "محاضر",
    workspaceBadge: "مساحة المحاضر",
    portalAriaLabel: "التنقل الرئيسي لمساحة المحاضر",
    defaultDisplayName: "محاضر",
    nav: {
      overview: "نظرة عامة",
      courses: "المقررات الدراسية",
      students: "الطلاب",
      attendance: "الجلسات والحضور",
      security: "الأمان والتنبيهات",
      analytics: "التقارير والتحليلات",
    },
    dashboard: {
      eyebrow: "مساحة المحاضر",
      greetingPrefix: "مرحباً",
      subtitle: "إدارة المقررات، فتح جلسات الحضور الذكية، ومتابعة تنبيهات الأمان من مكان واحد.",
      coursesStat: "مقررات نشطة",
      studentsStat: "إجمالي الطلاب",
      sessionsStat: "جلسات مفتوحة",
      primarySessionCta: "بدء جلسة حضور",
    },
    courses: {
      singular: "مقرر",
      plural: "المقررات الدراسية",
      addCta: "إضافة مقرر",
      emptyTitle: "لا توجد مقررات بعد",
      emptyBody: "ابدأ بإضافة مقررك الأول لتنظيم الطلاب وإطلاق جلسات الحضور.",
    },
    students: {
      singular: "طالب",
      plural: "الطلاب",
      pageSubtitle: "إضافة الطلاب مباشرة، استيراد الكشوف، وإدارة حالة القيد.",
    },
    attendance: {
      sessionsTitle: "الجلسات والحضور",
      pageSubtitle: "افتح جلسة حضور جديدة، اعرض رمز QR المتجدد، وتابع السجل الفوري.",
    },
    security: {
      pageSubtitle: "مراجعة التنبيهات عالية الخطورة وطلبات استعادة البصمة والتحقق.",
    },
    analytics: {
      pageSubtitle: "مؤشرات الانضباط ونسب الحضور عبر مقرراتك.",
    },
    auth: {
      loginSubtitle: "ادخل إلى مساحة عمل المحاضر لإدارة المقررات وجلسات الحضور.",
      signupSubtitle: "أنشئ مساحة عمل مستقلة لإدارة مقرراتك وحضور طلابك.",
      namePlaceholder: "د. أحمد محمد",
    },
  },
  teacher: {
    title: "teacher",
    titleLabel: "معلم",
    workspaceBadge: "مساحة المعلم",
    portalAriaLabel: "التنقل الرئيسي لمساحة المعلم",
    defaultDisplayName: "معلم",
    nav: {
      overview: "نظرة عامة",
      courses: "الفصول والمواد",
      students: "الطلاب",
      attendance: "الحصص والحضور",
      security: "الأمان والتنبيهات",
      analytics: "التقارير والمتابعة",
    },
    dashboard: {
      eyebrow: "مساحة المعلم",
      greetingPrefix: "مرحباً",
      subtitle: "نظّم فصولك الدراسية، سجّل حضور الحصص بسرعة، وتابع التزام طلابك بوضوح.",
      coursesStat: "فصول نشطة",
      studentsStat: "إجمالي الطلاب",
      sessionsStat: "حصص مفتوحة",
      primarySessionCta: "بدء تسجيل حضور",
    },
    courses: {
      singular: "فصل / مادة",
      plural: "الفصول والمواد",
      addCta: "إضافة فصل",
      emptyTitle: "لا توجد فصول بعد",
      emptyBody: "أضف فصلك الدراسي الأول لإدارة طلابك ومتابعة حضور الحصص.",
    },
    students: {
      singular: "طالب",
      plural: "الطلاب",
      pageSubtitle: "إضافة الطلاب إلى فصولك ومتابعة بياناتهم وحالة القيد.",
    },
    attendance: {
      sessionsTitle: "الحصص والحضور",
      pageSubtitle: "ابدأ حصة حضور جديدة، اعرض رمز QR للطلاب، وراجع الحاضرين.",
    },
    security: {
      pageSubtitle: "مراجعة محاولات التحقق غير المعتادة وطلبات استعادة الأجهزة.",
    },
    analytics: {
      pageSubtitle: "ملخص الالتزام ونسب الحضور اليومية لكل فصل.",
    },
    auth: {
      loginSubtitle: "ادخل إلى مساحة المعلم لإدارة الفصول وحضور الحصص.",
      signupSubtitle: "أنشئ مساحة عمل مستقلة لإدارة فصولك وحضور طلابك.",
      namePlaceholder: "أ. سارة محمود",
    },
  },
  faculty: {
    title: "faculty",
    titleLabel: "عضو هيئة تدريس",
    workspaceBadge: "هيئة التدريس",
    portalAriaLabel: "التنقل الرئيسي لمساحة عضو هيئة التدريس",
    defaultDisplayName: "عضو هيئة تدريس",
    nav: {
      overview: "نظرة عامة",
      courses: "المقررات الأكاديمية",
      students: "الطلاب المسجلون",
      attendance: "المحاضرات والحضور",
      security: "الحوكمة والأمان",
      analytics: "التقارير الأكاديمية",
    },
    dashboard: {
      eyebrow: "مساحة عضو هيئة التدريس",
      greetingPrefix: "مرحباً",
      subtitle: "إشراف أكاديمي متكامل على المقررات، المحاضرات، وسجلات الحضور الموثقة.",
      coursesStat: "مقررات نشطة",
      studentsStat: "طلاب مسجلون",
      sessionsStat: "محاضرات نشطة",
      primarySessionCta: "فتح جلسة حضور",
    },
    courses: {
      singular: "مقرر أكاديمي",
      plural: "المقررات الأكاديمية",
      addCta: "إضافة مقرر",
      emptyTitle: "لا توجد مقررات مسجلة بعد",
      emptyBody: "أنشئ المقرر الأكاديمي الأول لربط القوائم الطلابية وفتح المحاضرات.",
    },
    students: {
      singular: "طالب",
      plural: "الطلاب المسجلون",
      pageSubtitle: "إدارة القوائم الأكاديمية، الاستيراد، وحالة القيد في المقررات.",
    },
    attendance: {
      sessionsTitle: "المحاضرات والحضور",
      pageSubtitle: "إدارة جلسات المحاضرات، العرض المباشر لرمز QR، والتدقيق الحضوري.",
    },
    security: {
      pageSubtitle: "متابعة حوكمة الأجهزة، تنبيهات الأمان، وطلبات الاعتماد.",
    },
    analytics: {
      pageSubtitle: "تحليلات الحضور ومؤشرات الانتظام على مستوى المقررات.",
    },
    auth: {
      loginSubtitle: "ادخل إلى بوابة عضو هيئة التدريس لإدارة المقررات والمحاضرات.",
      signupSubtitle: "أنشئ حساباً أكاديمياً مستقلاً لإدارة مقرراتك وطلابك.",
      namePlaceholder: "د. خالد عبد الله",
    },
  },
  other: {
    title: "other",
    titleLabel: "صفة أخرى",
    workspaceBadge: "مساحة التدريس",
    portalAriaLabel: "التنقل الرئيسي لمساحة العمل",
    defaultDisplayName: "مشرف الجلسة",
    nav: {
      overview: "نظرة عامة",
      courses: "المجموعات والمواد",
      students: "المشاركون",
      attendance: "الجلسات والحضور",
      security: "الأمان والتنبيهات",
      analytics: "التقارير والتحليلات",
    },
    dashboard: {
      eyebrow: "مساحة العمل",
      greetingPrefix: "مرحباً",
      subtitle: "نظّم مجموعاتك، أطلق جلسات الحضور الموثقة، وتابع التقارير بمرونة.",
      coursesStat: "مجموعات نشطة",
      studentsStat: "إجمالي المشاركين",
      sessionsStat: "جلسات مفتوحة",
      primarySessionCta: "بدء جلسة حضور",
    },
    courses: {
      singular: "مجموعة / مادة",
      plural: "المجموعات والمواد",
      addCta: "إضافة مجموعة",
      emptyTitle: "لا توجد مجموعات بعد",
      emptyBody: "أضف مجموعتك الأولى لتسجيل المشاركين ومتابعة حضور الجلسات.",
    },
    students: {
      singular: "مشارك",
      plural: "المشاركون",
      pageSubtitle: "إضافة المشاركين وإدارة بياناتهم وحالة القيد بسهولة.",
    },
    attendance: {
      sessionsTitle: "الجلسات والحضور",
      pageSubtitle: "افتح جلسة جديدة، اعرض رمز QR المتجدد، وتابع الحضور لحظياً.",
    },
    security: {
      pageSubtitle: "مراجعة تنبيهات التحقق وطلبات استعادة الأجهزة المرتبطة.",
    },
    analytics: {
      pageSubtitle: "ملخص نسب الحضور والالتزام عبر جميع المجموعات.",
    },
    auth: {
      loginSubtitle: "ادخل إلى مساحة العمل لإدارة المجموعات وجلسات الحضور.",
      signupSubtitle: "أنشئ مساحة عمل مستقلة لإدارة جلساتك وحضور المشاركين.",
      namePlaceholder: "الاسم الكامل",
    },
  },
};

export function isProfessionalTitle(value: unknown): value is ProfessionalTitle {
  return value === "teacher" || value === "lecturer" || value === "faculty" || value === "other";
}

/**
 * Display-only terminology resolver.
 * Never alters authorization roles, database ownership, RLS, or routes.
 */
export function getTerminology(title: ProfessionalTitle = "lecturer"): HadarniTerminology {
  return TERMINOLOGY_MAP[title] ?? TERMINOLOGY_MAP.lecturer;
}
