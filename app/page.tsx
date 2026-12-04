import Link from "next/link";
import LiveStats from "@/components/LiveStats";
import { BOT_URL, BOT_USERNAME } from "@/lib/config";
import { URGENCY } from "@/lib/types";

const STEPS = [
  {
    title: "Житель отправляет фото и место",
    text: "В Telegram-боте или на сайте. Фото и геолокация в любом порядке, без регистрации.",
  },
  {
    title: "ИИ оценивает срочность",
    text: "Claude смотрит на фото и за несколько секунд определяет уровень воды и срочность: красная, жёлтая или зелёная.",
  },
  {
    title: "Диспетчер видит точку на карте",
    text: "Заявка появляется на карте без перезагрузки. Красные сверху. Диспетчер берёт её в работу, житель получает уведомление.",
  },
];

export default function Home() {
  return (
    <div className="min-h-dvh bg-slate-50 text-slate-900">
      <header className="mx-auto flex max-w-5xl items-center justify-between px-4 py-4">
        <span className="font-semibold">🆘 SOS-карта наводнений</span>
        <nav className="flex items-center gap-4 text-sm text-slate-600">
          <Link href="/map" className="hover:text-slate-900">
            Карта
          </Link>
          <Link href="/dashboard" className="hover:text-slate-900">
            Диспетчерам
          </Link>
        </nav>
      </header>

      <main className="mx-auto max-w-5xl px-4 pb-16">
        <section className="py-10 sm:py-16">
          <h1 className="max-w-3xl text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
            Спасатели видят, где вода опаснее всего — через секунды после фото
          </h1>
          <p className="mt-4 max-w-2xl text-lg text-slate-600">
            Во время наводнения звонков больше, чем операторов. Житель отправляет фото и точку, ИИ оценивает
            срочность, заявка сразу встаёт на карту штаба.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Link
              href="/report"
              className="rounded-xl bg-red-600 px-5 py-3 font-semibold text-white hover:bg-red-700"
            >
              Сообщить о затоплении
            </Link>
            <a
              href={BOT_URL}
              target="_blank"
              rel="noreferrer"
              className="rounded-xl bg-slate-900 px-5 py-3 font-semibold text-white hover:bg-slate-800"
            >
              Открыть бота @{BOT_USERNAME}
            </a>
            <Link
              href="/map"
              className="rounded-xl border border-slate-300 bg-white px-5 py-3 font-semibold text-slate-900 hover:bg-slate-100"
            >
              Смотреть карту
            </Link>
          </div>
          <p className="mt-3 text-sm text-slate-500">При угрозе жизни сразу звоните 101 или 112.</p>
        </section>

        <section aria-label="Сейчас на карте">
          <LiveStats />
        </section>

        <section className="mt-14">
          <h2 className="text-2xl font-semibold">Как это работает</h2>
          <ol className="mt-5 grid gap-4 sm:grid-cols-3">
            {STEPS.map((step, i) => (
              <li key={step.title} className="rounded-xl border border-slate-200 bg-white p-5">
                <span className="text-sm font-semibold text-slate-400">Шаг {i + 1}</span>
                <h3 className="mt-1 font-semibold">{step.title}</h3>
                <p className="mt-2 text-sm text-slate-600">{step.text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="mt-14">
          <h2 className="text-2xl font-semibold">Три уровня срочности</h2>
          <ul className="mt-5 grid gap-4 sm:grid-cols-3">
            {(["red", "yellow", "green"] as const).map((key) => (
              <li key={key} className="rounded-xl border border-slate-200 bg-white p-5">
                <span
                  className="inline-block rounded-full px-3 py-1 text-sm font-semibold text-white"
                  style={{ background: URGENCY[key].color }}
                >
                  {URGENCY[key].label}
                </span>
                <p className="mt-3 text-sm text-slate-600">{URGENCY[key].advice}</p>
              </li>
            ))}
          </ul>
        </section>

        <section className="mt-14 grid gap-4 sm:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-6">
            <h2 className="text-xl font-semibold">Жителям</h2>
            <p className="mt-2 text-sm text-slate-600">
              Отправьте фото и место. В ответ — оценка срочности и совет, что делать. В Telegram придёт сообщение,
              когда заявку возьмут в работу. Команда /my показывает ваши заявки.
            </p>
            <Link href="/report" className="mt-4 inline-block text-sm font-semibold text-red-700 hover:underline">
              Сообщить о затоплении →
            </Link>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-6">
            <h2 className="text-xl font-semibold">Диспетчерам</h2>
            <p className="mt-2 text-sm text-slate-600">
              Карта и список в реальном времени, фильтр по статусу, комментарии жителей. Смена статуса одним
              нажатием — житель узнаёт об этом сразу.
            </p>
            <Link href="/dashboard" className="mt-4 inline-block text-sm font-semibold text-slate-900 hover:underline">
              Войти в панель →
            </Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 py-6 text-center text-sm text-slate-500">
        SOS-карта наводнений · хакатон-прототип · Ташкент
      </footer>
    </div>
  );
}
