# SOS-карта наводнений

Житель отправляет Telegram-боту фото затопления и геолокацию. Claude оценивает фото,
заявка появляется на карте у спасателей в реальном времени.

Три кубика:

1. **Бот** — `app/api/telegram/route.ts`, `lib/bot.ts` (grammY, webhook).
2. **Анализ фото** — `lib/analyze.ts` (Claude vision через OpenRouter, строгий JSON `{water_level, urgency, description}`).
3. **Карта** — `app/map/page.tsx`, `components/MapView.tsx` (Leaflet + Supabase Realtime).

Стек: Next.js (App Router, TypeScript) на Vercel, Supabase (Postgres + Realtime + Storage).

## Как это работает

```
Telegram ──webhook──> /api/telegram ──> фото в Storage (bucket photos)
                           │            └─> Claude: water_level, urgency, description
                           ├─> pending_reports (ждём вторую половину: фото или гео)
                           └─> reports ──Realtime──> /map
```

- Фото и геолокация принимаются в любом порядке. Первая половина заявки ждёт вторую в таблице
  `pending_reports` по `chat_id` (до 60 минут).
- Webhook сразу отвечает Telegram `200`, а обработка идёт после ответа (`after()`), поэтому Telegram
  не шлёт повторов, пока фото анализируется.
- Если Claude не ответил, отказал или вернул мусор, заявка всё равно создаётся с запасным
  значением: срочность `yellow`, «нужна ручная проверка».

## Запуск локально

Нужен Node.js 22.7+ (скрипты запускаются как TypeScript напрямую).

```bash
npm install
cp .env.example .env.local   # и заполнить
npm run dev                  # http://localhost:3000/map
npm run seed                 # 6 тестовых заявок по Ташкенту
```

Бот работает через webhook, поэтому ему нужен публичный HTTPS-адрес — проще всего проверять на
Vercel-деплое.

## Env-переменные

| Переменная | Где нужна | Что это |
| --- | --- | --- |
| `TELEGRAM_BOT_TOKEN` | сервер | Токен бота от @BotFather |
| `TELEGRAM_WEBHOOK_SECRET` | сервер | Любая случайная строка. Telegram присылает её в заголовке, чужие запросы к webhook получают 403 |
| `OPENROUTER_API_KEY` | сервер | Ключ OpenRouter, через него вызывается Claude |
| `OPENROUTER_MODEL` | сервер, необязательно | Модель для анализа фото. По умолчанию `anthropic/claude-opus-5.5` |
| `NEXT_PUBLIC_SUPABASE_URL` | сервер и браузер | URL проекта Supabase |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | браузер | Публичный ключ (`sb_publishable_...`) |
| `SUPABASE_SERVICE_ROLE_KEY` | сервер | Секретный ключ (`sb_secret_...` или legacy `service_role`). В браузер не попадает |

## База

Схема лежит в `supabase/schema.sql`.

- `reports`: `id, created_at, lat, lng, photo_url, water_level, urgency (red/yellow/green), description, status (new/in_progress/done)`. Таблица добавлена в публикацию `supabase_realtime`.
- `pending_reports`: половинки заявок от бота, доступ только с сервера.
- Bucket `photos` — публичный на чтение.

Права для демо: по публичному ключу любой может читать заявки и менять у них только `status`.
Создаёт заявки только сервер. Авторизации диспетчеров нет — для продакшена её нужно добавить.

## Деплой и webhook

```bash
vercel link
vercel env add ...           # все переменные из таблицы выше, окружение production
vercel --prod
npm run webhook -- https://<ваш-домен>.vercel.app
```

`npm run webhook` ставит webhook на `<домен>/api/telegram` и печатает `getWebhookInfo`.

## Демо за 60 секунд

1. **0:00** — открыть `/map` на большом экране. На карте 6 точек по Ташкенту, справа список:
   красные сверху. Индикатор «онлайн» горит.
2. **0:10** — в Telegram открыть бота, нажать `/start`.
3. **0:15** — отправить фото затопления. Через несколько секунд бот отвечает срочностью,
   уровнем воды и коротким советом и просит геолокацию.
4. **0:30** — нажать кнопку «📍 Отправить геолокацию». Бот отвечает «Заявка принята».
   Кнопка работает только в Telegram на телефоне. С компьютера отправьте координаты текстом
   (`41.3111, 69.2797`) или ссылку из Google / Яндекс Карт.
5. **0:35** — на экране без перезагрузки карта сама перелетает к новой точке, открывается попап
   с фото и описанием, заявка подсвечивается в списке.
6. **0:45** — в списке нажать «Взять в работу», затем «Завершить»: статус меняется, завершённая
   заявка уходит вниз и тускнеет.
7. **0:55** — показать, что порядок не важен: сначала геолокация, потом фото — результат тот же.

Перед показом: `npm run seed`, чтобы вернуть 6 стартовых точек.

## Фото в seed

Тестовые фото взяты с Wikimedia Commons:

- «Abandoned Car in Floodwater» — Nigel Mykura, CC BY-SA 2.0
- «Banks Street Flooding 12 Dec 2009 NOLA» — Bart Everson (Editor B), CC BY 2.0
- «Car stuck in floodwater along NJ 3 in Secaucus 01» — Stuttle2, CC BY 4.0
- «Car in floodwater on Mill Lane» — David Martin, CC BY-SA 2.0
- «Poole, a car in floodwater on West Street» — Chris Downer, CC BY-SA 2.0
- «Christchurch, car park ticket machine stands in floodwater» — Chris Downer, CC BY-SA 2.0
