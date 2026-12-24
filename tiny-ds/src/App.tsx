import { useState } from 'react'
import { Button } from './components/Button/Button'
import './App.css'

export function App() {
  const [count, setCount] = useState(0)
  const [disabled, setDisabled] = useState(false)

  return (
    <main>
      <header>
        <strong>tiny-ds</strong>
        <select aria-label="Бренд" defaultValue="detmir"
          onChange={event => { document.documentElement.dataset.brand = event.target.value }}>
          <option value="detmir">Детский мир</option>
          <option value="zoozavr">Зоозавр</option>
          <option value="eshe">Ещё</option>
        </select>
      </header>
      <h1>Button</h1>
      <section aria-label="Пример кнопки">
        <div className="preview">
          <Button disabled={disabled} onClick={() => setCount(n => n + 1)}>Нажми меня</Button>
        </div>
        <footer>
          <label><input type="checkbox" checked={disabled}
            onChange={event => setDisabled(event.target.checked)} /> Отключить</label>
          <output>Нажатий — {count}</output>
        </footer>
      </section>
    </main>
  )
}
