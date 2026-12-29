'use client'

import { useEffect } from 'react'

export function CardexFiltrosController() {
  useEffect(() => {
    const formEl = document.getElementById('cardex-filtros') as HTMLFormElement | null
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

    function preparar() {
      const checked = form.querySelector('input[name="modo"]:checked') as HTMLInputElement | null
      const modo = checked?.value ?? ''
      form.querySelectorAll('[data-modo]').forEach((el) => {
        ;(el as HTMLInputElement).disabled = el.getAttribute('data-modo') !== modo
      })
      form.querySelectorAll('[data-filtro-sku]').forEach((el) => {
        ;(el as HTMLInputElement).disabled = modo === 'produto'
      })
    }

    function limparCampo(c: string) {
      const el = form.querySelector(`[data-criterio="${c}"]`)
      const box = form.querySelector(`[data-erro-for="${c}"]`)
      if (el) {
        el.removeAttribute('data-invalid')
        el.removeAttribute('aria-invalid')
      }
      if (box) {
        box.textContent = ''
        box.classList.add('hidden')
      }
    }

    function mostrar(c: string, msg: string) {
      const el = form.querySelector(`[data-criterio="${c}"]`) as HTMLElement | null
      const box = form.querySelector(`[data-erro-for="${c}"]`)
      if (el) {
        el.setAttribute('data-invalid', '1')
        el.setAttribute('aria-invalid', 'true')
      }
      if (box) {
        box.textContent = msg
        box.classList.remove('hidden')
      }
      return el
    }

    function validar() {
      ;['de', 'ate', 'sku', 'pedido', 'caixa', 'sku_comp', 'local'].forEach(limparCampo)
      const modo = (form.querySelector('input[name="modo"]:checked') as HTMLInputElement | null)?.value || 'produto'
      const dv = (form.querySelector('[name="de"]') as HTMLInputElement | null)?.value || ''
      const av = (form.querySelector('[name="ate"]') as HTMLInputElement | null)?.value || ''
      const iso = /^\d{4}-\d{2}-\d{2}$/
      const fields: Record<string, string> = {}
      const obrigaData = modo === 'periodo' || modo === 'produto'
      const parOk = iso.test(dv) && iso.test(av) && dv <= av
      if (obrigaData || ((dv || av) && !parOk)) {
        if (!dv && !av) {
          const both =
            modo === 'produto'
              ? 'Informe o produto e o período da consulta.'
              : 'Informe a data inicial e a data final.'
          fields.de = both
          fields.ate = both
        } else {
          if (!iso.test(dv)) fields.de = 'Informe a data inicial.'
          if (!iso.test(av)) fields.ate = 'Informe a data final.'
          if (!fields.de && !fields.ate && dv > av) {
            fields.de = 'A data inicial não pode ser posterior à data final.'
            fields.ate = 'A data final não pode ser anterior à data inicial.'
          }
        }
      }
      if (modo === 'produto') {
        const skuQ = form.querySelector('[data-criterio="sku"]') as HTMLInputElement | null
        const hidden = form.querySelector('input[data-sku-hidden]') as HTMLInputElement | null
        const texto = skuQ?.value.trim() ?? ''
        const id = hidden?.value ?? ''
        if (skuQ?.getAttribute('data-buscando') === '1') return false
        if (texto && !id) fields.sku = 'Selecione um produto válido na lista de resultados.'
        else if (!texto && !id) fields.sku = 'Informe o produto e o período da consulta.'
      } else {
        const comp = form.querySelector('[data-criterio="sku_comp"]') as HTMLInputElement | null
        const compId = form.querySelector('input[data-sku-comp]') as HTMLInputElement | null
        if (comp?.getAttribute('data-buscando') === '1') return false
        if (comp?.value.trim() && !compId?.value) {
          fields.sku_comp = 'Selecione um produto válido na lista de resultados.'
        }
      }
      const loc = form.querySelector('[data-criterio="local"]') as HTMLInputElement | null
      const locId = form.querySelector('input[name="local_id"]') as HTMLInputElement | null
      if (loc?.getAttribute('data-buscando') === '1') return false
      if (loc?.value.trim() && !locId?.value) {
        fields.local = 'Selecione um local válido na lista de resultados.'
      }
      if (modo === 'pedido' && !((form.querySelector('[name="pedido"]') as HTMLInputElement | null)?.value || '').trim()) {
        fields.pedido = 'Informe o número do pedido.'
      }
      if (modo === 'caixa' && !((form.querySelector('[name="caixa"]') as HTMLInputElement | null)?.value || '').trim()) {
        fields.caixa = 'Informe o código da caixa.'
      }
      let first: HTMLElement | null = null
      for (const k of ['de', 'ate', 'sku', 'pedido', 'caixa', 'sku_comp', 'local']) {
        if (!fields[k]) continue
        const el = mostrar(k, fields[k])
        if (!first) first = el
      }
      first?.focus()
      return !first
    }

    function onInput(ev: Event) {
      const t = ev.target as HTMLElement | null
      const c = t?.getAttribute?.('data-criterio')
      if (c) limparCampo(c)
    }

    function onChange(ev: Event) {
      const t = ev.target as HTMLInputElement | null
      if (t?.name === 'modo') {
        ;['de', 'ate', 'sku', 'pedido', 'caixa'].forEach(limparCampo)
        return
      }
      const c = t?.getAttribute?.('data-criterio')
      if (c) limparCampo(c)
    }

    function onSubmit(ev: SubmitEvent) {
      if (btn?.getAttribute('data-busy') === '1') {
        ev.preventDefault()
        return
      }
      if (!validar()) {
        ev.preventDefault()
        return
      }
      ev.preventDefault()
      preparar()
      if (!btn) {
        HTMLFormElement.prototype.submit.call(form)
        return
      }
      btn.setAttribute('data-busy', '1')
      btn.setAttribute('aria-busy', 'true')
      btn.disabled = true
      const spin = btn.querySelector('[data-spin]') as HTMLElement | null
      const label = btn.querySelector('[data-label]')
      if (spin) {
        spin.classList.remove('hidden')
        spin.style.display = 'inline-block'
      }
      if (label) label.textContent = 'Consultando...'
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

    form.addEventListener('input', onInput)
    form.addEventListener('change', onChange)
    form.addEventListener('submit', onSubmit)
    window.addEventListener('pageshow', restaurar)
    return () => {
      form.removeEventListener('input', onInput)
      form.removeEventListener('change', onChange)
      form.removeEventListener('submit', onSubmit)
      window.removeEventListener('pageshow', restaurar)
    }
  }, [])

  return null
}
