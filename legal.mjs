import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export const retentionDays = 30;
const exampleOperator = {
  name:"ООО «Студия речи Реплика»",
  address:"г. Примерск, ул. Диалоговая, д. 7, офис 2",
  email:"privacy@replica.example",
  serviceDetails:"Демонстрационный пример онлайн-школы Interactive.School. Все реквизиты вымышлены.",
  processors:"В учебном примере заявки доступны методисту школы. База и резервные копии размещены в России. Передача в CRM и мессенджеры не предусмотрена."
};
const escape = value => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");

function page(title, body) {
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} — Interactive.School</title><link rel="stylesheet" href="assets/school.css"></head><body><main class="legal"><a href="./#signup">← К форме записи</a><h1>${title}</h1>${body}<nav aria-label="Документы"><a href="privacy">Политика обработки данных</a><a href="consent">Согласие на обработку данных</a></nav></main></body></html>`;
}

export function bookingDocuments(path) {
  const live = Boolean(path);
  const operator = live ? JSON.parse(readFileSync(path, "utf8")) : exampleOperator;
  for (const key of ["name", "address", "email", "serviceDetails", "processors"]) {
    if (typeof operator[key] !== "string" || !operator[key].trim()) throw new Error("Не заполнено поле оператора: " + key);
  }
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(operator.email)) throw new Error("Проверьте почту для обращений");
  if (live && /\.example$/i.test(operator.email.trim())) throw new Error("Для приёма заявок нужна действующая почта оператора");
  const name = escape(operator.name.trim());
  const address = escape(operator.address.trim());
  const email = escape(operator.email.trim());
  const processors = escape(operator.processors.trim());
  const details = escape(operator.serviceDetails.trim());
  const mailbox = live ? `<a href="mailto:${email}">${email}</a>` : email;
  const who = `<p>${name}. Адрес для обращений — ${address}. Электронная почта — ${mailbox}.</p>`;
  const exampleNote = live ? "" : "<p class=\"mode-note\"><strong>Образец для вымышленной школы.</strong> Реквизиты и условия ниже приведены для примера. В демонстрации форма работает в браузере. Сайт не получает имя, телефон и выбранные ответы. Ученику никто не звонит.</p>";
  const term = `Обработка заявки прекращается после согласования занятия, отказа от записи или отзыва согласия. Невостребованная заявка хранится не дольше ${retentionDays} дней с момента отправки.`;
  const consentBody = who + `<p>Отмечая поле согласия и отправляя заявку, я разрешаю указанному оператору обработать мой телефон и те сведения, которые я заполню по желанию: имя, цель изучения английского, уровень и выбранный формат. Цель — ответить на моё обращение, подобрать время и согласовать пробный урок.</p>
    <p>Разрешаю сбор, запись, систематизацию, хранение, уточнение, извлечение, использование, блокирование, удаление и уничтожение этих сведений с использованием сайта и при работе ответственного сотрудника с заявкой. Сведения об обработке по поручению: ${processors}</p>
    <p>${term} Я могу отозвать согласие письмом на указанный выше электронный или почтовый адрес, указав телефон заявки. Согласие не распространяется на рекламу и публикацию моих данных.</p>`;
  const version = createHash("sha256").update(consentBody).digest("hex");
  const policyBody = `<h2>Кто отвечает за данные</h2>${who}<p>${details}</p>
    <h2>Запись на занятие</h2><p>Оператор обрабатывает обращения посетителей на основании их согласия по пункту 1 части 1 статьи 6 закона № 152-ФЗ. Для звонка нужен телефон. Имя, цель, уровень и формат посетитель указывает по желанию. Форма фиксирует время отправки, номер заявки и редакцию согласия. Оплата на сайте не принимается. Форма не оформляет рекламную подписку.</p>
    <h2>Хранение и доступ</h2><p>Заявки записываются в базу на территории России. С ними работают сотрудники, которым поручена запись на занятия. Доступ к базе ограничен на сервере. Публичного списка заявок нет. Сведения об обработке по поручению: ${processors}</p>
    <p>${term} После достижения цели или отзыва оператор удаляет сведения в сроки статьи 21 закона № 152-ФЗ, если закон не предусматривает иного основания для хранения. При подтверждённой неточности данные уточняются, на время проверки могут быть заблокированы.</p>
    <h2>При посещении сайта</h2><p>Для доступности сайта и защиты от перегрузки приложение кратковременно учитывает сетевой адрес в памяти. Счётчики посещений и рекламные cookies в приложение не встроены. Шрифты, изображения и аудио размещены на сайте.</p>
    <h2>Как обратиться</h2><p>По указанным выше адресам можно запросить сведения об обработке, потребовать уточнения, блокирования, прекращения обработки или удаления данных и отозвать согласие. Для поиска заявки сообщите номер телефона. Если потребуется проверить личность заявителя, оператор запросит необходимые сведения отдельно. Действия оператора можно обжаловать в Роскомнадзор или в суд.</p>`;
  return {live, version, consentBody,
    consent:page("Согласие на обработку персональных данных", exampleNote + consentBody),
    policy:page("Политика обработки персональных данных", exampleNote + policyBody),
    footer:live ? `<p>${name} · ${details}</p><p>${address} · ${mailbox}</p>` : `<p>Вымышленная школа · Учебный проект</p>`};
}
