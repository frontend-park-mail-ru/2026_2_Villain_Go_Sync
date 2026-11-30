# 2026_2_Villain_Go_Sync

Frontend-репозиторий команды "Злодей Go Synс". Проект - Headhunter

## Участники команды
- [Михаил Фролов](https://github.com/frolovme74)
- [Александр Воронков](https://github.com/Alexrovr)
- [Дарья Колесникова](https://github.com/kolesnikovadash-dev)
- [Герман Богуславский](https://github.com/NoPo6)

## Менторы
- frontend - [Александр Новиков](https://github.com/Wolfsanek2)
- backend - [Алексей Земляков](https://github.com/Alexeyzem)

## Ссылки
[Backend](https://github.com/go-park-mail-ru/2026_2_villain_go_sync_backend)

## Запуск

```bash
npm install
npm run dev        # dev-сервер на http://localhost:8000, пересобирает при изменениях
npm run build      # сборка для прода в папку dist/
npm run typecheck  # проверка типов TypeScript
npm run lint       # проверка линтером (npm run lint:fix — исправить автоматически)
```

Настройки сервера задаются переменными окружения или файлом `.env` в корне проекта (образец — `.env.example`).
Переменные окружения имеют приоритет над файлом; после изменения `.env` сервер нужно перезапустить.

- `PORT` — порт фронтенда, по умолчанию `8000`;
- `API_URL` — адрес бэкенда, по умолчанию `http://localhost:8080/api`. Фронтенд обращается к нему напрямую
  и передаёт cookie сессии, поэтому на бэкенде для адреса фронтенда должен быть разрешён CORS.

Production-сборка сохраняет просмотренные страницы каталога, вакансии и справочник категорий для работы без сети.
Service Worker работает по HTTPS и на `localhost`. Для публичного стенда нужен действующий HTTPS.

