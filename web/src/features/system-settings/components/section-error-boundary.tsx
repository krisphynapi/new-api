/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
 License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { Component, type ErrorInfo, type ReactNode } from 'react'

type SectionErrorBoundaryProps = {
  children: ReactNode
  /** 出错区域名称，展示给管理员看。 */
  label?: string
}

type SectionErrorBoundaryState = {
  error: Error | null
}

/**
 * 设置分区级错误边界。
 *
 * 系统设置聚合了十几个分区组件，任何一个分区在渲染期抛错
 * （如接口响应形状异常、第三方数据缺字段）都会沿 React 树向上炸掉
 * 整个设置页。这里把错误圈在分区内部：显示可读的错误说明与重试按钮，
 * 其余分区不受影响。
 */
export class SectionErrorBoundary extends Component<
  SectionErrorBoundaryProps,
  SectionErrorBoundaryState
> {
  state: SectionErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: Error): SectionErrorBoundaryState {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // 保留控制台输出便于排查（不吞栈）
    // eslint-disable-next-line no-console
    console.error('[SectionErrorBoundary]', this.props.label, error, info)
  }

  reset = () => {
    this.setState({ error: null })
  }

  render() {
    if (this.state.error) {
      return (
        <div
          role='alert'
          className='rounded-lg border border-red-500/40 bg-red-500/5 p-4 text-sm'
        >
          <p className='font-medium text-red-600 dark:text-red-400'>
            {this.props.label
              ? `「${this.props.label}」加载出错`
              : '该设置分区加载出错'}
          </p>
          <p className='text-muted-foreground mt-1 break-all font-mono text-xs'>
            {this.state.error.message}
          </p>
          <button
            type='button'
            onClick={this.reset}
            className='mt-3 rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-accent'
          >
            重试
          </button>
        </div>
      )
    }
    return this.props.children
  }
}
