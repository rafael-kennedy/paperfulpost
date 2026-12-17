from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, BinaryIO, TextIO, TYPE_CHECKING, Generator

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

from ..models.quote_create_original_type_1_disposition import QuoteCreateOriginalType1Disposition
from typing import cast






T = TypeVar("T", bound="QuoteCreateOriginalType1")



@_attrs_define
class QuoteCreateOriginalType1:
    """ 
        Attributes:
            disposition (QuoteCreateOriginalType1Disposition):
            hold_days (float | str):
     """

    disposition: QuoteCreateOriginalType1Disposition
    hold_days: float | str
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)





    def to_dict(self) -> dict[str, Any]:
        disposition = self.disposition.value

        hold_days: float | str
        hold_days = self.hold_days


        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({
            "disposition": disposition,
            "hold_days": hold_days,
        })

        return field_dict



    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        disposition = QuoteCreateOriginalType1Disposition(d.pop("disposition"))




        def _parse_hold_days(data: object) -> float | str:
            return cast(float | str, data)

        hold_days = _parse_hold_days(d.pop("hold_days"))


        quote_create_original_type_1 = cls(
            disposition=disposition,
            hold_days=hold_days,
        )


        quote_create_original_type_1.additional_properties = d
        return quote_create_original_type_1

    @property
    def additional_keys(self) -> list[str]:
        return list(self.additional_properties.keys())

    def __getitem__(self, key: str) -> Any:
        return self.additional_properties[key]

    def __setitem__(self, key: str, value: Any) -> None:
        self.additional_properties[key] = value

    def __delitem__(self, key: str) -> None:
        del self.additional_properties[key]

    def __contains__(self, key: str) -> bool:
        return key in self.additional_properties
