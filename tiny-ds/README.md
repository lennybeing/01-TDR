# tiny-ds

Тестовая площадка React + TypeScript + CSS. Для запуска выполните `npm ci`, затем `npm run dev`.

- `npm run check` запускает Oxlint, Vitest, проверку типов и сборку Vite.
- `npm run smoke` после сборки проверяет страницу в установленном Google Chrome на ширинах 320 и 1280 px.

## Обновление цветов

В [TDR-01](https://www.figma.com/design/Ck7dFHK0zXOwGa7K0PRrOh/TDR-01?node-id=0-1) запустите [TDR Variables Export](../plugins/01-TDR-variables-export/README.md). Выберите Primitives и Products, проверьте предупреждения и замените содержимое `src/styles/tokens.css` кодом вкладки Web. Повторите проверки.

Атрибут data-brand на html выбирает detmir, zoozavr или eshe. Цвета кнопки заданы семантическими токенами. Размеры, радиусы и типографика подобраны для демонстрации.
