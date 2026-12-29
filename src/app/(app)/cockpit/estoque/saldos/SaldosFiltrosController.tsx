'use client'

import { useEffect } from 'react'

export function SaldosFiltrosController() {
  useEffect(() => {
    const formEl = document.getElementById('saldos-filtros') as HTMLFormElement | null
    if (!formEl) return
    const form = formEl
    const btn = form.querySelector('[data-consultar]') as HTMLButtonElement | null

    function restaurar() {
      if (!btn) return
      btn.removeAttribute('data-busy')
      btn.removeAttribute('aria-busy')
      btn.disabled = false
      const spin = btn.querySelector('[data-spin]') as HTMLElement | null
      const label = btn.querySelector('[data-label]')
      if (spin) {
        spin.classList.add('hidden')
        spin.style.display = ''
      }
      if (label) label.textContent = 'Consultar'
    }

    function limparLocal() {
      const local = form.querySelector('[data-local-texto]')
      const box = form.querySelector('[data-erro-for="local"]')
      if (local) {
        local.removeAttribute('data-invalid')
        local.removeAttribute('aria-invalid')
      }
      if (box) {
        box.textContent = ''
        box.classList.add('hidden')
      }
    }

    function validar() {
      const aba = (form.querySelector('[name="aba"]') as HTMLInputElement | null)?.value || 'proprio'
      const visao = (form.querySelector('[name="visao"]') as HTMLInputElement | null)?.value || 'por_local'
      const textoEl = form.querySelector('[data-produto-texto]') as HTMLInputElement | null
      const hidden = form.querySelector('input[data-sku-hidden]') as HTMLInputElement | null
      const local = form.querySelector('[data-local-texto]') as HTMLInputElement | null
      const localId = form.querySelector('input[name="local_id"]') as HTMLInputElement | null
      const texto = textoEl?.value.trim() ?? ''
      const sku = hidden?.value ?? ''
      const locTxt = local?.value.trim() ?? ''
      const loc = localId?.value ?? ''
      if (textoEl?.getAttribute('data-buscando') === '1' || local?.getAttribute('data-buscando') === '1') {
        return false
      }
      limparLocal()
      let msgProd = ''
      let msgLoc = ''
      if (texto && !sku) {
        msgProd = 'Selecione um produto válido na lista de resultados.'
      } else if (aba === 'proprio' && visao !== 'total') {
        if (locTxt && !loc) {
          msgLoc = 'Selecione um local válido na lista de resultados.'
        } else if (!sku && !loc) {
          msgProd = 'Informe um produto ou selecione um local específico.'
          msgLoc = msgProd
        }
      } else if (!sku) {
        msgProd = 'Informe um produto para consultar.'
      }
      form.dispatchEvent(new CustomEvent('saldos-criterio', { detail: { produto: msgProd, local: msgLoc } }))
      if (msgLoc && local) {
        local.setAttribute('data-invalid', '1')
        local.setAttribute('aria-invalid', 'true')
      }
      const foco = msgProd ? textoEl : msgLoc ? local : null
      foco?.focus()
      return !msgProd && !msgLoc
    }

    function onSubmit(ev: SubmitEvent) {
      const sub = ev.submitter as HTMLElement | null
      if (!sub || sub.getAttribute('data-consultar') !== '1') return
      if (sub.getAttribute('data-busy') === '1') {
        ev.preventDefault()
        return
      }
      if (!validar()) {
        ev.preventDefault()
        return
      }
      ev.preventDefault()
      let marcar = form.querySelector('input[data-consultar-flag]') as HTMLInputElement | null
      if (!marcar) {
        marcar = document.createElement('input')
        marcar.type = 'hidden'
        marcar.name = 'consultar'
        marcar.setAttribute('data-consultar-flag', '1')
        form.appendChild(marcar)
      }
      marcar.value = '1'
      sub.setAttribute('data-busy', '1')
      sub.setAttribute('aria-busy', 'true')
      if (btn) btn.disabled = true
      const spin = sub.querySelector('[data-spin]') as HTMLElement | null
      const label = sub.querySelector('[data-label]')
      if (spin) {
        spin.classList.remove('hidden')
        spin.style.display = 'inline-block'
      }
      if (label) label.textContent = 'Consultando saldos...'
      const href = location.href
      const timer = window.setTimeout(() => {
        if (location.href === href) restaurar()
      }, 45000)
      window.addEventListener(
        'pagehide',
        () => {
          window.clearTimeout(timer)
        },
        { once: true },
      )
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          window.setTimeout(() => {
            try {
              HTMLFormElement.prototype.submit.call(form)
            } catch {
              window.clearTimeout(timer)
              restaurar()
            }
          }, 60)
        })
      })
    }

    form.addEventListener('submit', onSubmit)
    window.addEventListener('pageshow', restaurar)
    return () => {
      form.removeEventListener('submit', onSubmit)
      window.removeEventListener('pageshow', restaurar)
    }
  }, [])

  return null
}
