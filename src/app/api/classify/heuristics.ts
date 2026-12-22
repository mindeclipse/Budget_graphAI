export interface FastMatchResult {
  cleanTitle: string;
  categoryName: string;
}

/**
 * Ешелон 0: Миттєве евристичне розпізнавання популярних українських мерчантів (0 мс).
 * Повністю усуває таймаути Apple Shortcuts ("Час на запит сплив") при слабкому покритті зв'язку.
 */
export function getFastMerchantMatch(
  rawMerchant: string,
  cleaned: string
): FastMatchResult | null {
  const trimmedRaw = (rawMerchant || "").trim();
  if (
    /^(?:від:|на картку(?=[:.\s]|$)|переказ(?=[:.\s]|$))/iu.test(trimmedRaw)
  ) {
    return null;
  }

  const text = `${rawMerchant} ${cleaned}`.toLowerCase();

  // 1. Доставка та пошта
  if (/укрпошт|ukrposht/i.test(text)) {
    return { cleanTitle: "Укрпошта", categoryName: "Доставка" };
  }
  if (
    /нова.?пошт|nova.?posht|poshtomat|поштомат|np.?lviv|np.?kyiv/i.test(text)
  ) {
    return { cleanTitle: "Нова Пошта", categoryName: "Доставка" };
  }
  if (/meest|міст.?пошт/i.test(text)) {
    return { cleanTitle: "Meest Пошта", categoryName: "Доставка" };
  }

  // 1б. Улюбленці та ветеринарія (обов'язково ДО блоку здоров'я, щоб ветаптеки не матчились як людські)
  if (/petslike|петслайк/i.test(text)) {
    return { cleanTitle: "Petslike", categoryName: "Улюбленці" };
  }
  if (/master.?zoo|мастер.?зоо/i.test(text)) {
    return { cleanTitle: "MasterZoo", categoryName: "Улюбленці" };
  }
  if (/zoo.?complex|зоо.?комплекс/i.test(text)) {
    return { cleanTitle: "ZooComplex", categoryName: "Улюбленці" };
  }
  if (/(?:^|[^\p{L}\p{N}])(?:e-?zoo|е-?зоо)(?=[^\p{L}\p{N}]|$)/iu.test(text)) {
    return { cleanTitle: "E-ZOO", categoryName: "Улюбленці" };
  }
  if (/pet.?house|пет.?хаус/i.test(text)) {
    return { cleanTitle: "PetHouse", categoryName: "Улюбленці" };
  }
  if (/zoo.?bonus|зоо.?бонус/i.test(text)) {
    return { cleanTitle: "ZooBonus", categoryName: "Улюбленці" };
  }
  if (/чотири.?лапи|4.?лапи/i.test(text)) {
    return { cleanTitle: "4 Лапи", categoryName: "Улюбленці" };
  }
  if (/ветаптек|vet.?aptek|ветфарм|vet.?farm|зоофарм|zoo.?farm/i.test(text)) {
    return { cleanTitle: cleaned || "Ветаптека", categoryName: "Улюбленці" };
  }
  if (
    /ветклінік|ветклиник|ветлікар|ветврач|ветеринар|vet.?clinic|veterinar/i.test(
      text
    )
  ) {
    return { cleanTitle: cleaned || "Ветклініка", categoryName: "Улюбленці" };
  }
  if (
    /зоомагазин|zoo.?magazin|zoo.?mag|зоомаг|зоомаркет|zoo.?market|зоотовар|zoo.?tovar|зоодім|зоодом|зоосвіт|zoo.?svit|зооаптек|zoo.?shop|зоошоп|pet[\s-]?shop|pet[\s-]?market|pet[\s-]?store/i.test(
      text
    )
  ) {
    return { cleanTitle: cleaned || "Зоомагазин", categoryName: "Улюбленці" };
  }

  // 2. Здоров'я та догляд (аптеки, косметика, клініки)
  if (/подорожник|podorozhnyk/i.test(text)) {
    return {
      cleanTitle: "Аптека Подорожник",
      categoryName: "Здоров'я та догляд",
    };
  }
  if (
    /(?:аптек|apteka|знахар|бажаємо здоров)|(?:^|[^\p{L}\p{N}])(?:анц|anc)(?=[^\p{L}\p{N}]|$)|(?:^|[^\p{L}\p{N}])(?:фармац|фармак|farmak|pharma)/iu.test(
      text
    )
  ) {
    return { cleanTitle: "Аптека", categoryName: "Здоров'я та догляд" };
  }
  if (/(?:^|[^\p{L}])(?:eva|єва)(?=[^\p{L}]|$)/iu.test(text)) {
    return { cleanTitle: "EVA", categoryName: "Здоров'я та догляд" };
  }
  if (/watsons|ватсонс/i.test(text)) {
    return { cleanTitle: "Watsons", categoryName: "Здоров'я та догляд" };
  }
  if (/prostor|простор/i.test(text)) {
    return { cleanTitle: "Prostor", categoryName: "Здоров'я та догляд" };
  }

  // 3. Супермаркети та їжа
  if (/атб|atb/i.test(text)) {
    return { cleanTitle: "АТБ", categoryName: "Продукти" };
  }
  if (/сільпо|silpo/i.test(text)) {
    return { cleanTitle: "Сільпо", categoryName: "Продукти" };
  }
  if (/близенько|blyzenko/i.test(text)) {
    return { cleanTitle: "Близенько", categoryName: "Продукти" };
  }
  if (/рукавичка|rukavychka/i.test(text)) {
    return { cleanTitle: "Рукавичка", categoryName: "Продукти" };
  }
  if (/сім.?23|simi/i.test(text)) {
    return { cleanTitle: "Сім23", categoryName: "Продукти" };
  }
  if (/ашан|auchan|metro|метро|варус|varus|фора|fora/i.test(text)) {
    return { cleanTitle: cleaned || "Супермаркет", categoryName: "Продукти" };
  }

  // 4. Тютюн
  if (/овація|ovatsiya|ovaciya/i.test(text)) {
    return { cleanTitle: "Овація", categoryName: "Куріння" };
  }
  if (/табакерка|tabakerka|сигарний дім/i.test(text)) {
    return { cleanTitle: "Табакерка", categoryName: "Куріння" };
  }

  // 5. Транспорт та таксі
  if (/uklon|уклон/i.test(text)) {
    return { cleanTitle: "Таксі Uklon", categoryName: "Транспорт" };
  }
  if (/bolt/i.test(text) && !/food/i.test(text)) {
    return { cleanTitle: "Таксі Bolt", categoryName: "Транспорт" };
  }

  // 6. АЗС
  if (/okko|окко/i.test(text)) {
    return { cleanTitle: "АЗС OKKO", categoryName: "Авто" };
  }
  if (/wog|вог/i.test(text)) {
    return { cleanTitle: "АЗС WOG", categoryName: "Авто" };
  }
  if (/socar|сокар/i.test(text)) {
    return { cleanTitle: "АЗС Socar", categoryName: "Авто" };
  }

  // 7. Кафе та ресторани
  if (/dk shevchenka|dk.?kebab/i.test(text)) {
    return { cleanTitle: "Кебаб", categoryName: "Кафе та ресторани" };
  }
  if (/mcdonald|макдональд/i.test(text)) {
    return { cleanTitle: "McDonald's", categoryName: "Кафе та ресторани" };
  }
  if (/kfc|кфс/i.test(text)) {
    return { cleanTitle: "KFC", categoryName: "Кафе та ресторани" };
  }

  return null;
}
