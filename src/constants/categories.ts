import {
  ShoppingCart,
  Utensils,
  Car,
  Fuel,
  Shirt,
  HeartPulse,
  Home,
  Flame,
  GraduationCap,
  Sparkles,
  Package,
  TrendingUp,
  Briefcase,
  HelpCircle,
  Cigarette,
  Landmark,
  CreditCard,
  Tv,
  Wrench,
  Truck,
  PiggyBank,
  Gift,
  Coins,
  PawPrint,
  LucideIcon,
} from "lucide-react";

/** Заморожений порядок категорій v1 для зворотної сумісності індексних callback-ів Telegram. */
export const LEGACY_CATEGORIES_V1 = [
  "Продукти",
  "Кафе та ресторани",
  "Куріння",
  "Транспорт",
  "Авто",
  "Одяг та взуття",
  "Здоров'я та догляд",
  "Доставка",
  "Оренда та комуналка",
  "Підписки та сервіси",
  "Освіта та книги",
  "Розваги та хобі",
  "Покупки",
  "Інвестиції",
  "Зарплата/ФОП",
  "Інше",
] as const;

export const CATEGORIES = [
  "Продукти",
  "Кафе та ресторани",
  "Куріння",
  "Транспорт",
  "Авто",
  "Одяг та взуття",
  "Здоров'я та догляд",
  "Доставка",
  "Оренда та комуналка",
  "Підписки та сервіси",
  "Освіта та книги",
  "Розваги та хобі",
  "Покупки",
  "Улюбленці",
  "Інвестиції",
  "Зарплата/ФОП",
  "Інше",
] as const;

export type CategoryType = (typeof CATEGORIES)[number];

/** Стабільні короткі ASCII-слаги категорій (<= 16 символів) для Telegram callback_data. */
export const CATEGORY_SLUGS: Record<CategoryType, string> = {
  Продукти: "groceries",
  "Кафе та ресторани": "cafes",
  Куріння: "smoking",
  Транспорт: "transport",
  Авто: "auto",
  "Одяг та взуття": "clothing",
  "Здоров'я та догляд": "health",
  Доставка: "delivery",
  "Оренда та комуналка": "housing",
  "Підписки та сервіси": "subscriptions",
  "Освіта та книги": "education",
  "Розваги та хобі": "leisure",
  Покупки: "shopping",
  Улюбленці: "pets",
  Інвестиції: "investments",
  "Зарплата/ФОП": "salary",
  Інше: "other",
};

/** Безпечна Map-таблиця пошуку категорії за слагом (захист від prototype lookup). */
export const CATEGORY_BY_SLUG: ReadonlyMap<string, CategoryType> = new Map(
  (Object.entries(CATEGORY_SLUGS) as Array<[CategoryType, string]>).map(
    ([category, slug]) => [slug, category]
  )
);

export const INCOME_CATEGORIES = [
  "Інвестиції",
  "Зарплата/ФОП",
  "Заощадження",
  "Повернення / Кешбек",
  "Подарунок",
  "Інше",
] as const;

export type IncomeCategoryType = (typeof INCOME_CATEGORIES)[number];

export const CATEGORY_ICONS: Record<string, LucideIcon> = {
  // Актуальні категорії (для вибору в UI)
  Продукти: ShoppingCart,
  "Кафе та ресторани": Utensils,
  Куріння: Cigarette,
  Транспорт: Car,
  Авто: Fuel,
  "Одяг та взуття": Shirt,
  "Здоров'я та догляд": HeartPulse,
  Доставка: Truck,
  "Оренда та комуналка": Home,
  "Підписки та сервіси": Flame,
  "Освіта та книги": GraduationCap,
  "Розваги та хобі": Sparkles,
  Покупки: Package,
  Улюбленці: PawPrint,
  Інвестиції: TrendingUp,
  "Зарплата/ФОП": Briefcase,
  Заощадження: PiggyBank,
  "Повернення / Кешбек": Coins,
  Подарунок: Gift,
  Інше: HelpCircle,

  // Архівні / сумісні категорії з минулих місяців / виписок Привату
  Зоотовари: PawPrint,
  Тварини: PawPrint,
  "Здоров'я": HeartPulse,
  "Платежі за реквізитами": Landmark,
  АЗС: Fuel,
  "Оплата частинами / Кредити": CreditCard,
  "Побутова техніка": Tv,
  "Дім та ремонт": Wrench,
  Розваги: Sparkles,
  Краса: Sparkles,
  Послуги: Wrench,
  "Цифрові товари": Package,
};

export const CATEGORY_COLORS: Record<string, string> = {
  // Актуальні категорії
  Продукти: "#10B981", // Смарагдовий
  "Кафе та ресторани": "#F59E0B", // Бурштиновий
  Куріння: "#EF4444", // Червоний
  Транспорт: "#3B82F6", // Синій
  Авто: "#F97316", // Помаранчевий
  "Одяг та взуття": "#EC4899", // Рожевий
  "Здоров'я та догляд": "#14B8A6", // Бірюзовий
  Доставка: "#0EA5E9", // Небесно-блакитний
  "Оренда та комуналка": "#6366F1", // Індиго
  "Підписки та сервіси": "#8B5CF6", // Фіолетовий
  "Освіта та книги": "#A855F7", // Пурпурний
  "Розваги та хобі": "#F43F5E", // Рожево-червоний
  Покупки: "#06B6D4", // Циан
  Улюбленці: "#84CC16", // Лаймовий
  Інвестиції: "#22C55E", // Зелений
  "Зарплата/ФОП": "#34D399", // М'ятний
  Заощадження: "#10B981", // Смарагдовий
  "Повернення / Кешбек": "#F59E0B", // Бурштиновий
  Подарунок: "#EC4899", // Рожевий
  Інше: "#71717A", // Сірий

  // Архівні / сумісні категорії
  Зоотовари: "#84CC16", // Лаймовий
  Тварини: "#84CC16", // Лаймовий
  "Здоров'я": "#14B8A6", // Бірюзовий
  "Платежі за реквізитами": "#818CF8", // Світлий індиго
  АЗС: "#F97316", // Помаранчевий
  "Оплата частинами / Кредити": "#FB7185", // Кораловий
  "Побутова техніка": "#38BDF8", // Небесно-блакитний
  "Дім та ремонт": "#D97706", // Теплий бурштиновий
  Розваги: "#F43F5E", // Рожево-червоний
  Краса: "#EC4899", // Рожевий
  Послуги: "#94A3B8", // Слейт
  "Цифрові товари": "#06B6D4", // Циан
};
