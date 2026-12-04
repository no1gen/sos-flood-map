# SOS-карта наводнений

Житель отправляет фото затопления и место — в Telegram-боте или на сайте. Claude оценивает фото,
заявка появляется на карте у спасателей в реальном времени. Диспетчер берёт её в работу, житель
получает уведомление.

Прод: https://sos-flood-map.vercel.app · Бот: [@floodanalysbot](https://t.me/floodanalysbot)

## Что внутри

| Страница | Для кого | Что делает |
| --- | --- | --- |
| `/` | все | Лендинг: что это, живые цифры, ссылки на бота, форму и карту |
| `/report` | жители | Форма: фото + точка на карте + детали. Открывается и как Telegram Mini App |
| `/map` | все | Публичная карта, только чтение. Новые точки появляются сами |
| `/dashboard` | диспетчеры | Вход по аккаунту. Карта, список, фильтр по статусу, комментарии жителей, смена статуса |

Бот ([lib/bot.ts](lib/bot.ts)):

- фото и геолокация в любом порядке; с компьютера — координаты текстом (`41.3111, 69.2797`) или
  ссылка из Google / Яндекс Карт (Telegram на компьютере не умеет отправлять геолокацию);
- любой другой текст — детали к заявке (сколько людей, телефон). Видят только диспетчеры;
- `/my` — последние заявки и их статус;
- уведомление жителю, когда диспетчер меняет статус;
- кнопки «Заявка на карте» и «Карта» открывают сайт внутри Telegram (Mini App).

Анализ фото ([lib/analyze.ts](lib/analyze.ts)): Claude vision через OpenRouter, строгий JSON
`{water_level, urgency, description}`. Если модель не ответила, отказала или вернула мусор, заявка
всё равно создаётся: срочность `yellow`, «нужна ручная проверка».

Стек: Next.js (App Router, TypeScript) на Vercel, Supabase (Postgres + Realtime + Storage + Auth),
grammY, Leaflet.

## Как это работает

```
Telegram ──webhook──> /api/telegram ─┐
Сайт / Mini App ────> /api/reports ──┼─> фото в Storage ─> Claude ─> reports ──Realtime──> /map, /dashboard
                                     │
Диспетчер ──> /api/reports/:id/status ─> reports.status ─> сообщение жителю в Telegram
```

- В боте первая половина заявки ждёт вторую в `pending_reports` по `chat_id` (до 60 минут).
- Webhook сразу отвечает Telegram `200`, обработка идёт после ответа (`after()`), поэтому Telegram
  не шлёт повторов, пока фото анализируется.

## Запуск локально

Нужен Node.js 22.7+ (скрипты запускаются как TypeScript напрямую).

```bash
npm install
cp .env.example .env.local   # и заполнить
npm run dev                  # http://localhost:3000
npm run seed                 # 6 тестовых заявок по Ташкенту
```

Бот работает через webhook, ему нужен публичный HTTPS-адрес — проверяйте на Vercel-деплое.

## Env-переменные

| Переменная | Где нужна | Что это |
| --- | --- | --- |
| `TELEGRAM_BOT_TOKEN` | сервер | Токен бота от @BotFather |
| `TELEGRAM_WEBHOOK_SECRET` | сервер | Случайная строка. Telegram присылает её в заголовке, чужие запросы к webhook получают 403 |
| `OPENROUTER_API_KEY` | сервер | Ключ OpenRouter, через него вызывается Claude |
| `OPENROUTER_MODEL` | сервер, необязательно | Модель для анализа фото. По умолчанию `anthropic/claude-opus-5.5` |
| `NEXT_PUBLIC_SUPABASE_URL` | сервер и браузер | URL проекта Supabase |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | браузер | Публичный ключ (`sb_publishable_...`) |
| `SUPABASE_SERVICE_ROLE_KEY` | сервер | Секретный ключ (`sb_secret_...`). В браузер не попадает |
| `DISPATCHER_INVITE_CODE` | сервер | Код, который вводит новый диспетчер при регистрации на `/dashboard` |
| `APP_URL` | сервер, необязательно | Публичный адрес приложения для кнопок Mini App. На Vercel подставляется сам |
| `NEXT_PUBLIC_BOT_USERNAME` | необязательно | Имя бота без `@` для ссылок на сайте |

## База и доступ

Схема: [supabase/schema.sql](supabase/schema.sql).

- `reports` — заявки. В публикации `supabase_realtime`.
- `report_owners` — кто из Telegram отправил заявку. Только сервер; `chat_id` не попадает в браузер.
- `pending_reports` — половинки заявок от бота. Только сервер.
- Bucket `photos` — публичный на чтение.

Кто что может:

- **Без входа**: читать заявки без поля `comment`. Менять ничего нельзя.
- **Диспетчер (вошёл в аккаунт)**: читает всё, меняет статус через `/api/reports/:id/status`.
- **Сервер (секретный ключ)**: создаёт заявки, пишет владельцев и статусы.

Аккаунт диспетчера создаётся на `/dashboard` → «Зарегистрироваться» с кодом приглашения.
Любой вошедший пользователь — диспетчер; ролей нет.

Не сделано для продакшена: лимит запросов на `/api/reports` (каждый запрос — платный вызов ИИ),
роли диспетчеров, модерация фото.

## Деплой и webhook

```bash
vercel link
vercel env add ...           # переменные из таблицы выше, окружение production
vercel --prod
npm run webhook -- https://<ваш-домен>.vercel.app
```

`npm run webhook` ставит webhook, список команд бота и кнопку меню «Заявка» (Mini App).

## Демо за 60 секунд

Подготовка: `npm run seed`, войти на `/dashboard` на большом экране, бот открыт на телефоне.

1. **0:00** — `/dashboard`: 6 точек по Ташкенту, красные сверху, индикатор «онлайн».
2. **0:10** — на телефоне отправить боту фото затопления. Через несколько секунд ответ: срочность,
   уровень воды, совет.
3. **0:25** — нажать «📍 Отправить геолокацию». Бот: «Заявка принята».
4. **0:30** — на экране без перезагрузки карта перелетает к новой точке, открывается попап с фото.
5. **0:35** — дописать боту текст: «нас трое, один ребёнок». В панели у заявки появляется
   комментарий жителя.
6. **0:45** — в панели нажать «Взять в работу». На телефон приходит «Вашу заявку взяли в работу».
7. **0:55** — показать `/report`: тот же путь без Telegram, с сайта.

## Фото в seed

Тестовые фото взяты с Wikimedia Commons:

- «Abandoned Car in Floodwater» — Nigel Mykura, CC BY-SA 2.0
- «Banks Street Flooding 12 Dec 2009 NOLA» — Bart Everson (Editor B), CC BY 2.0
- «Car stuck in floodwater along NJ 3 in Secaucus 01» — Stuttle2, CC BY 4.0
- «Car in floodwater on Mill Lane» — David Martin, CC BY-SA 2.0
- «Poole, a car in floodwater on West Street» — Chris Downer, CC BY-SA 2.0
- «Christchurch, car park ticket machine stands in floodwater» — Chris Downer, CC BY-SA 2.0
