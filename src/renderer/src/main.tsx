import '@douyinfe/semi-ui/dist/css/semi.min.css'
import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
// 必须在所有 semi-ui 组件导入之后：组件自带 CSS 会再次声明主题变量，theme 需最后生效
import './theme.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)