export interface CityChip {
    name: string
    href: string
}

interface CityChipRowProps {
    heading: string
    cities: CityChip[]
}

export default function CityChipRow({ heading, cities }: CityChipRowProps) {
    if (cities.length === 0) return null

    return (
        <section className="mt-4">
            <h2 className="text-lg sm:text-xl font-semibold mb-3">{heading}</h2>
            <div className="flex flex-row gap-2 flex-wrap">
                {cities.map((city) => (
                    <a
                        key={city.href}
                        href={city.href}
                        className="px-3 py-1 rounded-full text-xs font-medium transition-all border bg-transparent text-text/70 border-text/20 hover:border-text/50"
                    >
                        {city.name}
                    </a>
                ))}
            </div>
        </section>
    )
}
