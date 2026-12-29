from enum import StrEnum

class CustodyTimelineObject(StrEnum):
    CUSTODY_TIMELINE = "custody_timeline"

    def __str__(self) -> str:
        return str(self.value)
