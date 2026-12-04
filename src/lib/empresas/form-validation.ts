import { validateCNPJ, validateCPF } from '@/utils/brasilian-formatters'
import type { EmpresaFormSectionId } from '@/constants/empresa-form'

export type EmpresaFieldIssue = {
  field: string
  section: EmpresaFormSectionId
  summary: string
  message: string
}

type Rule = {
  field: string
  section: EmpresaFormSectionId
  summary: string
  required?: string
  validate?: (value: string) => string | null
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function emailOrEmpty(invalidMessage: string) {
  return (value: string) => {
    if (!value.trim()) return null
    return EMAIL.test(value.trim()) ? null : invalidMessage
  }
}

const RULES: Rule[] = [
  {
    field: 'nome',
    section: 'corporativo',
    summary: 'Razão social obrigatória.',
    required: 'A razão social é obrigatória.',
  },
  {
    field: 'tipo_societario',
    section: 'corporativo',
    summary: 'Tipo societário obrigatório.',
    required: 'Selecione o tipo societário.',
  },
  {
    field: 'cnpj',
    section: 'corporativo',
    summary: 'CNPJ obrigatório.',
    required: 'O CNPJ é obrigatório.',
    validate: (value) => (validateCNPJ(value) ? null : 'O CNPJ informado é inválido.'),
  },
  {
    field: 'email',
    section: 'contato',
    summary: 'E-mail corporativo inválido.',
    validate: emailOrEmpty('Informe um e-mail corporativo válido.'),
  },
  {
    field: 'telefone',
    section: 'contato',
    summary: 'Telefone obrigatório.',
    required: 'O telefone da empresa é obrigatório.',
  },
  {
    field: 'endereco',
    section: 'contato',
    summary: 'Endereço obrigatório.',
    required: 'Informe um endereço válido.',
  },
  {
    field: 'financeiro_email',
    section: 'financeiro',
    summary: 'E-mail financeiro inválido.',
    validate: emailOrEmpty('Informe um e-mail financeiro válido.'),
  },
  {
    field: 'responsavel_nome',
    section: 'representante',
    summary: 'Nome obrigatório.',
    required: 'O nome do representante é obrigatório.',
  },
  {
    field: 'responsavel_cpf',
    section: 'representante',
    summary: 'CPF obrigatório.',
    required: 'O CPF do representante é obrigatório.',
    validate: (value) => (validateCPF(value) ? null : 'O CPF informado é inválido.'),
  },
  {
    field: 'responsavel_nacionalidade',
    section: 'representante',
    summary: 'Nacionalidade obrigatória.',
    required: 'A nacionalidade do representante é obrigatória.',
  },
  {
    field: 'responsavel_estado_civil',
    section: 'representante',
    summary: 'Estado civil obrigatório.',
    required: 'O estado civil do representante é obrigatório.',
  },
  {
    field: 'responsavel_profissao',
    section: 'representante',
    summary: 'Profissão obrigatória.',
    required: 'A profissão do representante é obrigatória.',
  },
  {
    field: 'responsavel_cargo',
    section: 'representante',
    summary: 'Cargo obrigatório.',
    required: 'O cargo do representante é obrigatório.',
  },
  {
    field: 'responsavel_email',
    section: 'representante',
    summary: 'E-mail obrigatório.',
    required: 'O e-mail do representante é obrigatório.',
    validate: (value) => (EMAIL.test(value.trim()) ? null : 'Informe um e-mail válido.'),
  },
  {
    field: 'responsavel_telefone',
    section: 'representante',
    summary: 'Telefone obrigatório.',
    required: 'O telefone do representante é obrigatório.',
  },
]

function readValue(source: FormData | Record<string, string>, field: string): string {
  if (source instanceof FormData) return String(source.get(field) ?? '')
  return source[field] ?? ''
}

export function validateEmpresaCadastro(source: FormData | Record<string, string>): EmpresaFieldIssue[] {
  const issues: EmpresaFieldIssue[] = []
  for (const rule of RULES) {
    const value = readValue(source, rule.field)
    if (rule.required && !value.trim()) {
      issues.push({
        field: rule.field,
        section: rule.section,
        summary: rule.summary,
        message: rule.required,
      })
      continue
    }
    if (rule.validate && value.trim()) {
      const message = rule.validate(value)
      if (message) {
        issues.push({
          field: rule.field,
          section: rule.section,
          summary: rule.field === 'cnpj' ? 'CNPJ inválido.' : rule.field === 'responsavel_cpf' ? 'CPF inválido.' : rule.summary,
          message,
        })
      }
    }
  }
  return issues
}

const SERVER_FIELD_HINTS: { test: RegExp; field: string }[] = [
  { test: /cnpj/i, field: 'cnpj' },
  { test: /cpf/i, field: 'responsavel_cpf' },
  { test: /responsavel_email|e-mail do representante/i, field: 'responsavel_email' },
  { test: /telefone/i, field: 'telefone' },
  { test: /endereco|endereço/i, field: 'endereco' },
]

export function fieldForServerMessage(message: string): string | null {
  const hit = SERVER_FIELD_HINTS.find((item) => item.test.test(message))
  return hit?.field ?? null
}

export function sectionOfField(field: string): EmpresaFormSectionId | null {
  return RULES.find((rule) => rule.field === field)?.section ?? null
}
