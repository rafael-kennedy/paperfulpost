from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, BinaryIO, TextIO, TYPE_CHECKING, Generator

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset







T = TypeVar("T", bound="CustodyCorrectionType0")



@_attrs_define
class CustodyCorrectionType0:
    """ 
        Attributes:
            field (str):
            value (str):
            previous (str):
            reason (str): miskeyed, wrong_page_match, wrong_field_result, wrong_postmark or other.
     """

    field: str
    value: str
    previous: str
    reason: str
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)





    def to_dict(self) -> dict[str, Any]:
        field = self.field

        value = self.value

        previous = self.previous

        reason = self.reason


        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({
            "field": field,
            "value": value,
            "previous": previous,
            "reason": reason,
        })

        return field_dict



    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        field = d.pop("field")

        value = d.pop("value")

        previous = d.pop("previous")

        reason = d.pop("reason")

        custody_correction_type_0 = cls(
            field=field,
            value=value,
            previous=previous,
            reason=reason,
        )


        custody_correction_type_0.additional_properties = d
        return custody_correction_type_0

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
